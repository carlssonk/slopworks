import { recorder, commandEvidence } from './evidence.ts'
import { checksLabel, type Verification } from '../src/verification.ts'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Project, Run, Revision } from '../src/model.ts'
import type { WebHost } from './providers/browser.ts'
import { commandResult } from './workspace.ts'
import {
  clean,
  validateRelease,
  approve,
  reviewHead,
  snapshot,
  pinCandidate,
  validateProject,
} from './git.ts'
import { branchStatus, combinedDiff, pin, pinned } from './links.ts'
import { check, reviewWithWarning } from './advisory.ts'
import { recording } from './reviews.ts'
function assertOriginal(path: string, rev: Revision) {
  const head = clean(path)
  if (head.branch !== rev.branch || head.base !== rev.base)
    throw Error(rev.key + ' branch changed. Start again from the current revision.')
}
export function localHead(p: Project, run: Run) {
  return branchStatus(
    run,
    pinned(p, run).map(({ repo }) => pin(repo, clean(repo.path))),
  )
}
export function childRun(run: Run, rev: Revision): Run {
  return {
    ...run,
    base: rev.base,
    branch: rev.branch,
    candidate: rev.candidate,
    diff: rev.diff,
    commitCount: rev.commitCount,
    checks: rev.checks,
    refNamespace: 'refs/slopworks/',
  }
}
export function preflight(p: Project, run: Run) {
  const rows = pinned(p, run)
  const status = localHead(p, run)
  if (!rows.some((x) => x.rev.candidate) || combinedDiff(run.repositories!) !== run.diff)
    throw Error('The review no longer matches.')
  for (const { repo, rev } of rows) {
    if (!rev.candidate) {
      assertOriginal(repo.path, rev)
      continue
    }
    const part = childRun(run, rev)
    part.repository = repo.repository
    reviewHead(repo, part)
    validateRelease(repo, part)
  }
  return { rows, applied: status.applied }
}
export function approveAll(p: Project, run: Run, save: () => void) {
  const { rows } = preflight(p, run)
  for (const { repo, rev } of rows)
    if (rev.candidate) {
      try {
        approve(repo, { ...childRun(run, rev), repository: repo.repository })
        rev.published = true
        save()
      } catch (e) {
        run.error =
          'Publication stopped at ' +
          rev.key +
          '. Check the branches and retry approval. ' +
          (e as Error).message
        save()
        throw Error(run.error)
      }
    }
  delete run.error
}
async function integrated(
  p: Project,
  rows: ReturnType<typeof pinned>,
  signal: AbortSignal,
  after: boolean,
  report: Verification,
) {
  if (!p.integration) return
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-combined-'))
  try {
    for (const { repo, rev } of rows) {
      const dir = join(root, rev.key)
      mkdirSync(dir)
      await snapshot(repo, (after && rev.candidate) || rev.base, dir, signal)
    }
    const { code, output } = await commandResult(root, p.integration, signal)
    commandEvidence(
      p.integration,
      code,
      output,
      recorder(report, after ? 'after' : 'before'),
      'Integration check',
    )
    return code
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

// Verification is identical for local and hosted imports. A host supplies
// scratch Git repositories and an isolated app server when needed.
export async function verifyReview(
  p: Project,
  run: Run,
  dir: string,
  signal: AbortSignal,
  host?: (repo: Project) => WebHost | undefined,
  deadline?: number,
) {
  const rows = run.repositories ? pinned(p, run) : undefined
  const report: Verification = { observations: [], tests: [], media: 'none' }
  if (rows) {
    for (const { repo, rev } of rows) {
      validateProject(repo, rev.base)
      if (!rev.candidate) continue
      const part = { ...childRun(run, rev), repository: repo.repository }
      pinCandidate(repo, part)
      rev.diff = part.diff
      rev.commitCount = part.commitCount
    }
    run.diff = combinedDiff(run.repositories!)
    if (run.diff.length > 400000) throw Error('Combined diff too large. Submit a smaller change.')
    run.verification = report
  } else pinCandidate(p, run)
  const changed = rows?.filter((row) => row.rev.candidate)
  const primary = changed?.find((row) => row.repo.runner?.kind !== 'cli') ?? changed?.[0]
  if (primary) {
    run.candidate = primary.rev.candidate
    run.commitCount = primary.rev.commitCount
    run.previewRepo = primary.rev.id
    run.recording = recording(primary.repo)
  }
  async function inspect(repo: Project, part: Run, captures: string) {
    const since = Date.now()
    try {
      part.checks = await check(deadline, repo, part, captures, signal, host?.(repo))
    } catch (error) {
      signal.throwIfAborted()
      part.checks = reviewWithWarning(repo, part, captures, since, error)
    }
  }
  if (!rows || !changed) return inspect(p, run, dir)
  const summary: string[] = []
  for (const row of changed) {
    const { repo, rev } = row
    const main = row === primary
    const part = {
      ...childRun(run, rev),
      verification: undefined as Verification | undefined,
      recording: recording(repo),
    }
    await inspect(
      { ...repo, integration: p.integration },
      part,
      main ? dir : join(dir, rev.key + '-captures'),
    )
    rev.checks = part.checks!
    if (part.verification) {
      rev.verification = part.verification
      if (main) {
        report.media = part.verification.media
        report.manual = part.verification.manual
        report.navigation = part.verification.navigation
      }
      report.observations.push(
        ...part.verification.observations.map((row) => ({
          ...row,
          label: (rev.key + ' · ' + row.label).slice(0, 400),
        })),
      )
      report.tests.push(
        ...part.verification.tests.map((path) => (rev.key + ' · ' + path).slice(0, 400)),
      )
    }
    summary.push(...rev.checks.map((note) => rev.key + ' · ' + note))
  }
  if (p.integration) {
    try {
      const before = await integrated(p, rows, signal, false, report)
      const after = await integrated(p, rows, signal, true, report)
      summary.push(
        !before && !after
          ? 'Integration check passed on original and combined revisions'
          : 'Integration check · exit ' + before + ' → ' + after,
      )
    } catch (e) {
      signal.throwIfAborted()

      recorder(report, 'after')('Slopworks', 'Combined · ' + checksLabel, {
        status: 'failed',
        detail: (e as Error).message.slice(-1200),
      })
      summary.push('Integration check did not pass')
    }
  }
  run.checks = summary
}
