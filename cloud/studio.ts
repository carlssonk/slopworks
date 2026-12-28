import { snapshot } from '../server/team.ts'
import { z } from 'zod'
import type { Project, Run, StudioAssignment, Target } from '../src/model.ts'
import { briefSchema, reviewSchema, reserveCorrection } from '../server/studio-contract.ts'
import { proofFile, featureSchema } from '../server/feature.ts'
import { writable } from '../server/repository.ts'
import { assessVisual, sheetSchema, visualPacket } from '../server/visual.ts'
import type { Job } from './protocol.ts'
import type { Records } from './database.ts'

function requireStep(condition: unknown): asserts condition {
  if (!condition) throw Error('Inactive or out-of-order Studio assignment.')
}
function same(a?: Target, b?: Target) {
  return a?.machine === b?.machine && a?.agent === b?.agent
}
export function available(state: Records) {
  return (
    !!state.target &&
    state.target.agent !== 'Codex Cloud' &&
    (!state.reviewer || same(state.reviewer, state.target))
  )
}
export function enableStudio(state: Records, run: Run, prior?: Run) {
  const p = state.projects.find((p) => p.id === run.project)
  if (!available(state) || p?.runner?.kind !== 'browser')
    throw Error(
      'Studio needs a browser project and a paired Codex or Claude Code runner, or Claude Code Cloud. Use the same connection for visual review or turn it off.',
    )
  if (prior && (!same(prior.target, state.target) || !same(prior.reviewer, state.reviewer)))
    throw Error('Restore the original Studio connections to continue.')
  if (run.retryOf && prior && state.runs.some((r) => r.retryOf === run.retryOf && r.studio))
    throw Error('Use the latest Studio attempt to retry.')
  run.studio = {
    ...snapshot(state, prior?.studio),
    assignments: [],
    brief: prior?.studio?.brief,
    correction: prior?.studio?.correction,
  }
  if (prior) {
    run.preferences = prior.preferences
    run.feature = prior.feature
    run.requirements = run.studio.brief?.requirements
    run.autoVisualRepair = prior.autoVisualRepair
    run.timeout = prior.timeout
    if (prior.repaired) run.repaired = true
  }
}

// The planner follows the implementation connection. Image review always uses
// the explicitly enabled visual connection, never the code review override.
export function assignmentTarget(run: Run, job: Job): Target {
  const target = run.target!
  if (!job.studio || !run.studio?.team || target.agent === 'Claude Code Cloud') return target
  if (job.stage === 'visual') return run.reviewer!
  const role = job.stage === 'brief' ? 'Atlas' : job.stage === 'review' ? 'Scout' : 'Mika'
  const key = run.studio.team[role].connection
  if (key === 'default') return target
  for (const agent of ['Codex', 'Claude Code'] as const)
    if (key === target.machine + '/' + agent) return { agent, machine: target.machine }
  throw Error('Studio connection unavailable.')
}

function current(run: Run, stage: StudioAssignment['stage']) {
  return run.studio!.assignments.findLast((a) => a.stage === stage)
}
function begin(
  run: Run,
  stage: StudioAssignment['stage'],
  role: StudioAssignment['role'],
  input: string,
  dependencies: StudioAssignment['stage'][],
) {
  const list = run.studio!.assignments
  const task: StudioAssignment = {
    id: crypto.randomUUID(),
    stage,
    role,
    input,
    attempt: list.filter((t) => t.stage === stage).length + 1,
    started: Date.now(),
    state: 'running',
    dependencies: dependencies.flatMap((name) => current(run, name)?.id ?? []),
  }
  list.push(task)
  return task
}
function done(task: StudioAssignment, result: string, failure?: string) {
  task.ended = Date.now()
  if (failure) {
    task.failure = failure
    task.state = 'failed'
  } else {
    task.result = result
    task.state = 'complete'
  }
}

// Only the isolated verifier can attach the result of a Git checkpoint.
// The next review must name that exact commit, even on a saved-candidate retry.
export function studioCheckpoint(run: Run, job: Job, sha: string, parent?: Run) {
  const flow = job.studio!
  requireStep(run.status === 'verifying' && run.studio?.brief && job.handoff === 'ready')
  if (flow.sha) {
    requireStep(
      job.stage === 'repair' &&
        job.repaired &&
        run.studio.correction?.sha === flow.sha &&
        sha !== flow.sha,
    )
    run.repaired = true
  } else if (run.refresh || run.rerecord || run.resume === 'verification') {
    if (run.rerecord) requireStep(sha === parent?.candidate)
    if (run.resume === 'verification') requireStep(run.saved?.sha === sha)
    done(begin(run, 'restore', 'Slopworks', sha, []), sha)
  } else requireStep(job.stage === 'build')
  run.candidate = sha
  job.studio = { sha }
  delete run.studio.review
  delete run.studio.reviewedSha
  delete run.visual
  delete run.diff
}

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const paths = z.array(z.string().min(1).max(320)).min(1).max(100)
const measurement = z.strictObject({
  stage: z.enum(['baseline', 'verify']),
  input: sha,
  end: z.boolean(),
  failure: z.string().min(1).max(600).optional(),
  diff: z.string().min(1).max(400000).optional(),
  changed: paths.optional(),
  feature: featureSchema.optional(),
})
export function measure(run: Run, job: Job, project: Project, body: unknown) {
  const data = measurement.parse(body)
  const flow = job.studio!
  const base = data.stage === 'baseline'
  requireStep(
    flow.sha &&
      run.status === 'verifying' &&
      job.handoff === 'ready' &&
      data.input === (base ? run.base : flow.sha),
  )
  const last = current(run, data.stage)
  if (!data.end) {
    requireStep(!last || last.input !== data.input)
    if (!base) requireStep(current(run, 'baseline')?.state === 'complete')
    begin(
      run,
      data.stage,
      'Slopworks',
      data.input,
      base
        ? []
        : ['baseline', job.repaired ? 'correct' : current(run, 'restore') ? 'restore' : 'build'],
    )
    return
  }
  requireStep(last?.state === 'running' && last.input === data.input)
  if (!base) {
    requireStep(
      data.diff &&
        data.changed?.every((f) =>
          project.repository ? writable(project, f) : project.editable.includes(f),
        ),
    )
    if (data.feature) {
      requireStep(JSON.stringify(data.feature.requirements) === JSON.stringify(run.requirements))
      if (run.feature) requireStep(JSON.stringify(data.feature) === JSON.stringify(run.feature))
      run.feature = data.feature
    }
    run.diff = data.diff
    flow.changed = data.changed
    flow.failure = data.failure
  }
  done(
    last,
    base ? 'Desktop and mobile baseline captured' : 'Desktop and mobile checks passed',
    data.failure,
  )
}

export function prepareStudio(
  run: Run,
  job: Job,
  stage: NonNullable<Job['stage']>,
  input: string | undefined,
  parent?: Run,
  sheet?: unknown,
) {
  const studio = run.studio!,
    flow = job.studio!
  const initial = parent?.candidate ?? run.base
  const pinned = flow.sha
  requireStep(input && (!job.runtime || stage === 'plan'))
  if (stage === 'brief') {
    requireStep(
      !studio.brief &&
        !job.stage &&
        run.status === 'building' &&
        !run.refresh &&
        !run.rerecord &&
        input === initial,
    )
    return begin(run, 'brief', 'Atlas', input, [])
  }
  requireStep(studio.brief)
  if (stage === 'build') {
    requireStep(
      run.status === 'building' &&
        !run.refresh &&
        !run.rerecord &&
        run.resume !== 'verification' &&
        input === initial &&
        (!job.stage || job.stage === 'brief'),
    )
    return begin(run, 'build', 'Mika', input, ['brief'])
  }
  requireStep(pinned && input === pinned && run.status === 'verifying')
  const verify = current(run, 'verify')
  requireStep(verify?.input === pinned)
  if (stage === 'plan') {
    requireStep(verify.state === 'running' && !run.feature && (job.plans ?? 0) < 2)
    job.plans = (job.plans ?? 0) + 1
    return begin(run, 'plan', 'Slopworks', input, [job.repaired ? 'correct' : 'build'])
  }
  if (stage === 'review') {
    requireStep(flow.changed && verify.state !== 'running' && !studio.review)
    studio.review = {
      verdict: 'incomplete',
      findings: [],
      unexamined: 'Awaiting independent review.',
    }
    return begin(run, 'review', 'Scout', input, ['verify'])
  }
  requireStep(studio.reviewedSha === pinned && studio.review?.verdict !== 'incomplete')
  if (stage === 'visual') {
    requireStep(job.stage === 'review' && run.reviewer && !flow.failure && !run.visual)
    flow.code = sheetSchema.parse(sheet).code
    run.visual = { status: 'pending' }
    return begin(run, 'visual', 'Scout', input, ['review'])
  }
  requireStep(
    stage === 'repair' &&
      !job.repaired &&
      (!run.reviewer || flow.failure || run.visual?.status === 'complete'),
  )
  requireStep(reserveCorrection(run, flow.failure, true))
  job.repaired = true
  delete run.repairReason
  return begin(run, 'correct', 'Mika', input, ['review', 'visual'])
}

export function studioVisualPacket(run: Run, sheet: unknown) {
  return visualPacket(run, sheetSchema.parse(sheet).image)
}

// Retain the existing routine contract: verification.json contains an array,
// including when the requested result is exactly one brief or verdict.
function single<T>(schema: z.ZodType<T>, edits: Partial<Record<string, string>>): T {
  const raw = edits[proofFile]
  requireStep(raw && raw.length <= 8002)
  return z.array(schema).length(1).parse(JSON.parse(raw))[0]
}
export function studioReply(
  run: Run,
  job: Job,
  project: Project,
  edits: Partial<Record<string, string>>,
) {
  const studio = run.studio!,
    flow = job.studio!
  const task = studio.assignments.find((a) => a.id === job.task)
  requireStep(task?.state === 'running' && (!flow.sha || task.input === flow.sha))
  if (task.stage === 'brief') {
    const brief = single(briefSchema, edits)
    requireStep(
      brief.files.every((f) =>
        project.repository ? writable(project, f) : project.editable.includes(f),
      ),
    )
    studio.brief = brief
    job.requirements = run.requirements = brief.requirements
    done(task, brief.scope)
    return { [proofFile]: JSON.stringify(brief) }
  }
  if (task.stage === 'review') {
    const review = single(reviewSchema, edits)
    requireStep(
      review.findings.every((f) => flow.changed?.includes(f.file)) &&
        (review.verdict !== 'changes' || review.findings.length),
    )
    studio.review = review
    requireStep(review.verdict !== 'incomplete')
    studio.reviewedSha = task.input
    done(task, [review.verdict, ...review.findings.map((f) => f.file + ' · ' + f.note)].join(' · '))
    return { [proofFile]: JSON.stringify(review) }
  }
  if (task.stage === 'visual') {
    requireStep(flow.code)
    run.visual = assessVisual(edits, flow.code)
    requireStep(run.visual.status === 'complete')
    done(task, 'Visual assessment received')
  } else done(task, task.stage === 'plan' ? 'Demo plan received' : 'Edits received')
  return edits
}

export function ready(
  run: Run,
  job: Job,
  data: Pick<Run, 'candidate' | 'diff' | 'feature' | 'repaired'>,
) {
  const studio = run.studio!,
    flow = job.studio!
  requireStep(
    flow.sha &&
      data.candidate === flow.sha &&
      data.diff === run.diff &&
      !!data.repaired === !!run.repaired &&
      studio.reviewedSha === flow.sha &&
      studio.review &&
      studio.review.verdict !== 'incomplete' &&
      current(run, 'verify')?.state === 'complete' &&
      !flow.failure &&
      !studio.assignments.some((a) => a.state === 'running') &&
      job.stage === (run.reviewer ? 'visual' : 'review') &&
      (!run.reviewer || run.visual?.status === 'complete') &&
      !!data.feature &&
      JSON.stringify(data.feature) === JSON.stringify(run.feature),
  )
  requireStep(!reserveCorrection(run, undefined, true))
  studio.ended = Date.now()
}
