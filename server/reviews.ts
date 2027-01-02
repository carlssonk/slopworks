import { errorMessage } from '../src/errors.ts'
import { z } from 'zod'
import { prerequisite } from '../src/autopilot.ts'
import {
  projectVersion,
  busy,
  repoNames,
  type Project,
  type Run,
  type State,
  type Repository,
  viewsFor,
} from '../src/model.ts'
import { concerns, finding, hasMedia, hasVideo } from '../src/verification.ts'
import { connected } from './projects.ts'
import { ownerProof, pinProof } from './proof.ts'
import { pin, pendingPublication } from './links.ts'
import type { Decision } from './decision.ts'

export const sha = z.string().regex(/^[a-f0-9]{40}$/, 'Expected a full Git commit ID.')
// No revspec expressions, command flags, arbitrary refs or paths. Resolve
// names in an explicit namespace, and use only object IDs after intake.
const branchName = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine(
    (name) =>
      !name.startsWith('-') &&
      !name.startsWith('refs/') &&
      name !== 'HEAD' &&
      !/[\x00-\x20\x7f~^:?*\[\\]/.test(name) &&
      !name.includes('..') &&
      !name.includes('@{') &&
      name
        .split('/')
        .every(
          (part) => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'),
        ),
    'Enter a branch name or a full commit ID.',
  )
const change = z.strictObject({
  project: z.string().min(1),
  goal: z.string().trim().max(512).optional(),
  parent: z.uuid().optional(),
})
export const submission = z.union([
  change.extend({
    head: branchName,
    base: branchName.optional(),
    criteria: z.string().trim().max(120).optional(),
    proof: ownerProof.nullish(),
  }),
  change.extend({
    heads: z.record(z.string(), branchName).refine((heads) => Object.keys(heads).length > 0),
  }),
])
export type Submission = z.infer<typeof submission>
type Pin = { branch: string; base: string; candidate?: string; title?: string }

export function lookup(state: State, id: string) {
  const run = state.runs.find((r) => r.id === id)
  if (!run) throw Error('Unknown review.')
  return run
}

export function prepareReview(state: State, input: Submission) {
  const project = connected(state, input.project)
  const repos = repoNames(project)
  const linked = repos.length > 1
  if (linked !== 'heads' in input)
    throw Error(
      linked
        ? 'Choose a source ref for each changed repository.'
        : 'Choose a branch or commit to review.',
    )
  const heads = 'heads' in input ? input.heads : { [repos[0].id]: input.head }
  for (const id of Object.keys(heads)) {
    if (!repos.some((r) => r.id === id && !r.readOnly))
      throw Error('Unknown or read-only repository.')
  }
  return { project, input, rows: repos.map((repo) => ({ repo, source: heads[repo.id] })) }
}

export function startReview(state: State, request: ReturnType<typeof prepareReview>, pins: Pin[]) {
  const { project: p, input, rows } = request
  const single = 'head' in input ? input : undefined
  const parent = input.parent ? lookup(state, input.parent) : undefined
  const first = pins[0]
  if (rows.length !== pins.length || !first) throw Error('Missing repository revision.')
  if (single?.base && single.base !== first.branch && single.base !== first.base)
    throw Error('The requested base does not match the release branch or its current commit.')
  const run: Run = {
    id: crypto.randomUUID(),
    project: p.id,
    imported: true,
    time: Date.now(),
    status: 'queued',
    goal:
      input.goal ||
      parent?.goal ||
      pins.find((x) => x.title)?.title?.slice(0, 512) ||
      'Review ' + (single?.head ?? p.name),
    criteria: single?.criteria ?? parent?.criteria ?? '',
    provider: 'Git',
    branch: first.branch,
    base: first.base,
    profileVersion: projectVersion(p),
    parent: parent?.id,
    revision: (parent?.revision ?? 0) + 1,
    timeout: state.timeout,
    feedback: parent?.changeRequest?.text,
    region: parent?.changeRequest?.region,
    moment: parent?.changeRequest?.moment,
  }
  for (const [i, { source }] of rows.entries()) {
    const current = pins[i]
    sha.parse(current.base)
    if (source) {
      sha.parse(current.candidate)
      if (current.candidate === current.base)
        throw Error('The selected commit is already on the release branch.')
    } else if (current.candidate) throw Error('Unexpected change to an unselected repository.')
  }
  if (single) {
    run.source = single.head
    run.candidate = first.candidate
    run.repository = p.repository
    run.recording = recording(p)
    pinProof(p, run, single.proof === undefined ? parent?.proof : single.proof)
  } else {
    run.repositories = rows.map(({ repo, source }, i) => ({
      ...pin(repo, { base: pins[i].base, branch: pins[i].branch }),
      source,
      candidate: pins[i].candidate,
    }))
  }
  // Retries can arrive before verification, or after it superseded the parent.
  // Never reuse checks when the base, scope or review request changed.
  const existing = state.runs.find(
    (r) =>
      r.project === p.id &&
      r !== parent &&
      (busy(r) || r.status === 'review') &&
      r.base === run.base &&
      (run.repositories
        ? r.repositories?.length === run.repositories.length &&
          run.repositories.every(
            (rev, i) =>
              rev.id === r.repositories?.[i]?.id &&
              rev.candidate === r.repositories[i].candidate &&
              rev.base === r.repositories[i].base,
          )
        : !r.repositories && r.candidate === run.candidate),
  )
  if (existing) {
    if (
      existing.imported &&
      ['queued', 'verifying', 'review'].includes(existing.status) &&
      existing.profileVersion === run.profileVersion &&
      existing.parent === run.parent &&
      existing.goal === run.goal &&
      existing.criteria === run.criteria &&
      existing.source === run.source &&
      !run.repositories?.some((rev, i) => rev.source !== existing.repositories?.[i]?.source) &&
      JSON.stringify(existing.proof) === JSON.stringify(run.proof)
    )
      return { run: existing, created: false }
    throw Error('This change is already in the review queue.')
  }
  if (
    parent &&
    (parent.project !== p.id || parent.status !== 'review' || pendingPublication(parent))
  )
    throw Error('Only open, unpublished reviews can be revised.')
  if (
    state.runs.some(
      (r) =>
        r.project === p.id &&
        busy(r) &&
        (r.status === 'publishing' ||
          r.status === 'publishQueued' ||
          (parent && r.parent === parent.id)),
    )
  )
    throw Error('Wait for the current release or revision to finish.')
  state.runs.unshift(run)
  return { run, created: true }
}

// The CLI only needs repository identities and the status of the submitted
// revision. Keep unrelated diffs, command output and verification settings out.
export function submissionProject(p: Project) {
  return {
    id: p.id,
    name: p.name,
    repositories: repoNames(p).map(({ id, path, key, readOnly, releaseBranch }) => ({
      id,
      path,
      key,
      readOnly,
      releaseBranch,
    })),
  }
}
export function reviewSummary(r: Run) {
  const report = r.verification
  const warnings =
    report && r.checks?.length
      ? concerns(report).map((row) => finding(row) + ' · ' + row.label)
      : []
  if (report && r.checks?.length && !report.observations.length)
    warnings.push('No automated checks ran.')
  return {
    id: r.id,
    project: r.project,
    revision: r.revision,
    status: r.status,
    title: r.goal,
    branch: r.branch,
    base: r.base,
    candidate: r.candidate,
    source: r.source,
    repositories: r.repositories?.map(({ id, key, source, candidate, branch, base }) => ({
      id,
      key,
      source,
      candidate,
      branch,
      base,
    })),
    warnings,
    feedback: r.changeRequest,
    reason: r.reason,
    error: r.error,
  }
}

export function recording(p: Repository): Run['recording'] {
  const runner = p.runner
  if (!runner) return
  return runner.kind === 'game' ? { kind: 'game', seed: runner.seed } : { kind: runner.kind }
}
export function deliver(state: State, run: Run) {
  if (!run.checks?.length || !run.candidate || !run.diff) throw Error('Incomplete review.')
  if (run.parent) {
    const previous = lookup(state, run.parent)
    if (previous.project !== run.project || previous.status !== 'review')
      throw Error('The previous review changed.')
    previous.status = 'revised'
  }
  run.status = 'review'
  run.delivered = Date.now()
}
export function fail(run: Run, error: unknown) {
  run.status = 'failed'
  run.error = errorText(error)
}
export function errorText(error: unknown) {
  return (
    error instanceof z.ZodError ? (error.issues[0]?.message ?? error.message) : errorMessage(error)
  ).slice(0, 600)
}
export function decide(state: State, run: Run, input: Exclude<Decision, { action: 'cancel' }>) {
  const p = connected(state, run.project)
  if (run.status !== 'review' || !run.checks?.length || !run.candidate || !run.diff)
    throw Error('This change is no longer awaiting review.')
  if (state.runs.some((r) => r.parent === run.id && busy(r)))
    throw Error('Wait for the new revision or cancel it first.')
  if (input.action !== 'approve' && pendingPublication(run))
    throw Error('Finish the partial release first.')
  if (input.action === 'approve') {
    const waiting = prerequisite(run, state.runs)
    if (waiting) throw Error(waiting + '.')
    if (run.imported && run.profileVersion !== projectVersion(p))
      throw Error('Project settings changed. Recheck before releasing.')
    if (
      state.runs.some(
        (r) =>
          r.project === run.project &&
          r.id !== run.id &&
          r.status === 'review' &&
          pendingPublication(r),
      )
    )
      throw Error('Finish this project’s partial release before approving another change.')
    if (
      state.runs.some(
        (r) =>
          r.project === run.project && (r.status === 'publishing' || r.status === 'publishQueued'),
      )
    )
      throw Error('Another release is in progress.')
    return
  }
  if (input.action === 'reject') {
    run.reason = input.reason
    run.status = 'rejected'
    run.decided = Date.now()
    return
  }
  const device = input.region?.device ?? input.moment?.device
  if (
    device &&
    (!hasMedia(run) ||
      !viewsFor(run.recording?.kind).includes(device) ||
      (input.moment && !hasVideo(run)))
  )
    throw Error('This view is unavailable.')
  run.changeRequest = { text: input.reason, region: input.region, moment: input.moment }
}
