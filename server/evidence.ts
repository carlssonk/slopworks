import type { Project, Run } from '../src/model.ts'
import type { Observation, Result, Verification } from '../src/verification.ts'
import { testing } from './project-map.ts'
import { git } from './git.ts'
import { commandResult, inSnapshot } from './workspace.ts'

export type RecordResult = (source: Observation['source'], label: string, value: Result) => void

export function createReport(p: Project, run: Run): Verification {
  // Use Git's paths, never the agent's description of its edits.
  const tests: string[] = []
  if (run.candidate && /^[a-f0-9]{40}$/.test(run.candidate)) {
    const changes = git(
      p.path,
      'diff',
      '--name-status',
      '--no-renames',
      '-z',
      run.base,
      run.candidate,
    ).split('\0')
    for (let i = 0; i + 1 < changes.length; i += 2) {
      const path = changes[i + 1]
      if (
        testing.test(path) ||
        /(^|\/)(package\.json|pytest\.ini|pyproject\.toml|(?:jest|playwright|vitest)\.config\..+)$/.test(
          path,
        )
      )
        tests.push(
          (changes[i] === 'A' ? 'Added' : changes[i] === 'D' ? 'Removed' : 'Modified') +
            ' · ' +
            path.slice(0, 380),
        )
    }
  }
  return { observations: [], tests, media: 'none' }
}

export function recorder(report: Verification, side: 'before' | 'after'): RecordResult {
  return (source, name, value) => {
    const label = name.slice(0, 400)
    let row = report.observations.find((r) => r.label === label && r.source === source)
    if (!row) {
      row = { label, source }
      report.observations.push(row)
    }
    row[side] = { ...value, detail: value.detail?.slice(-1200) }
  }
}

function commandLabel(args: string[]) {
  return args.map((arg) => (/^[a-zA-Z0-9_./=-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(' ')
}

export function commandEvidence(
  command: string[],
  code: number,
  output: string,
  record: RecordResult,
  label: string,
  source: Observation['source'] = 'Project',
) {
  // Vite gets a fresh output directory for each snapshot.
  const args =
    label === 'Vite build'
      ? command.map((arg, i) => (command[i - 1] === '--outDir' ? '<output>' : arg))
      : command
  record(source, label + ' · ' + commandLabel(args), {
    status: code === 0 ? 'passed' : 'failed',
    exit: code,
    detail: output.trim() || undefined,
  })
}

// An agent command cannot prepare or change the snapshot used for project
// checks. It has no access to the runner's credentials or the working tree.
export async function proposedCheck(
  p: Project,
  run: Run,
  signal: AbortSignal,
  report: Verification,
) {
  if (run.invalidProposal) {
    recorder(report, 'after')('Agent', 'Optional agent check', {
      status: 'skipped',
      detail: 'The agent supplied an invalid verification proposal. No proposed command ran.',
    })
    return
  }
  const command = run.proposal?.command
  if (!command || !p.agentChecks || run.repositories) return
  for (const side of ['before', 'after'] as const) {
    if (side === 'before' && !run.proposal?.compare) continue
    const record = recorder(report, side)
    await inSnapshot(
      { ...p, runner: undefined },
      side === 'before' ? run.base : run.candidate!,
      signal,
      async (root) => {
        try {
          const { code, output } = await commandResult(root, command, signal)
          commandEvidence(command, code, output, record, 'Proposed check', 'Agent')
        } catch (error) {
          signal.throwIfAborted()
          record('Agent', 'Proposed check · ' + commandLabel(command), {
            status: 'unavailable',
            detail: (error as Error).message,
          })
        }
      },
    )
  }
}

// The detected command is only the entry file. When it fails the same way before
// the change, it usually needs arguments, so it says nothing about the change.
function quietGuess(report: Verification, p: Project) {
  const { runner } = p
  if (runner?.kind !== 'cli' || runner.command.length !== 2 || runner.command[1] !== p.entry) return
  const label = 'Invocation · ' + commandLabel(runner.command)
  const row = report.observations.find((item) => item.source === 'Project' && item.label === label)
  if (row?.before?.status !== 'failed' || row.after?.status !== 'failed') return
  if (row.before.exit !== row.after.exit) return
  for (const side of [row.before, row.after]) {
    side.status = 'observed'
    side.value = 'Not used as a check'
  }
}

// Report the assertions actually executed, independently of the text the
// planner used to describe the desired outcome.
export function finishReport(
  report: Verification,
  p: Project,
  run: Run,
  proof: Run['proof'],
  differences: string[],
  changed: boolean,
) {
  const after = recorder(report, 'after')
  if (report.media !== 'none') {
    const label = p.runner?.kind === 'cli' ? 'Terminal output' : 'Captured views'
    quietGuess(report, p)
    recorder(report, 'before')('Slopworks', label, { status: 'observed', value: 'Original' })
    after('Slopworks', label, { status: 'observed', value: changed ? 'Changed' : 'Identical' })
  }
  if (run.criteria) after('Owner', 'Required text · ' + run.criteria, { status: 'passed' })
  if (run.feature)
    for (const [i, step] of run.feature.steps.entries()) {
      if (!('test' in step)) continue
      const scope = run.feature.requirements[step.test - 1].view ?? 'desktop and mobile'
      after(
        run.proof ? 'Owner' : 'Agent',
        'Step ' + (i + 1) + ' · ' + scope + ' · ' + JSON.stringify(step),
        { status: 'passed' },
      )
    }
  for (const label of differences) after('Slopworks', label, { status: 'observed' })
  for (const side of ['before', 'after'] as const) {
    const record = recorder(report, side)
    for (const saved of p.regressions ?? [])
      record('Owner', 'Saved check · ' + saved.label, { status: 'passed' })
    if (proof?.kind === 'startup') {
      const source = run.proof ? 'Owner' : 'Agent'
      record(source, 'Startup proof', {
        status: 'passed',
        detail:
          side === 'before'
            ? 'Observed exception · ' + proof.error
            : 'Loaded without exception · ' + proof.result,
      })
      if (side === 'before') continue
    }
    if (proof?.kind === 'game')
      record('Owner', 'Player result', {
        status: 'passed',
        detail:
          (side === 'before' ? 'Missing · ' : 'Present · ') +
          proof.result +
          ' · Preserved · ' +
          proof.preserve,
      })
    if (proof?.kind === 'cli')
      record('Owner', 'Expected output', {
        status: 'passed',
        detail: side === 'before' ? proof.error : proof.result,
      })
    if (p.visible.length)
      record('Project', 'Visible · ' + p.visible.join(', '), { status: 'passed' })
    if (p.runner && p.runner.kind !== 'cli' && p.runner.steps.length)
      record('Project', 'Scenario · ' + p.runner.steps.length + ' steps', { status: 'passed' })
    if (report.navigation?.length)
      record('Agent', 'Navigation · ' + report.navigation.length + ' steps', { status: 'passed' })
  }
}
