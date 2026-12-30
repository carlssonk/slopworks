import { hostedCapabilities } from './capabilities.ts'
import type { Source } from './github.ts'
import { pinned } from '../server/links.ts'
import { createTask, type TaskBase, type TaskInput } from '../server/tasks.ts'
import type { Project } from '../src/model.ts'
import { busy, projectFull } from '../src/model.ts'
import { online, queued, type Run } from '../src/model.ts'
import type { Records } from './database.ts'
import { held } from './hold.ts'
import { createJob } from './jobs.ts'
import { machineFor } from './personal.ts'
import type { Job } from './protocol.ts'

export function jobRuns(state: Records) {
  return [
    ...(state.planning
      ?.filter((item) => !item.answer && item.run.status !== 'failed')
      .map((item) => item.run) ?? []),
    ...state.runs,
    ...(state.autonomy?.sessions.flatMap((s) => (s.discovery ? [s.discovery] : [])) ?? []),
  ]
}
export function parentRun(state: Records, run: Run) {
  if (!run.parent) return
  const parent = state.runs.find((r) => r.id === run.parent && r.project === run.project)
  if (!parent) throw Error('Missing original review.')
  return parent
}
export function builderSlots(state: Records, machine: string) {
  return state.jobs.filter((job) => job.machine === machine && job.handoff !== 'ready').length
}

export function enqueue(
  state: Records,
  project: Project,
  pin: TaskBase,
  input: TaskInput,
  source: Source,
) {
  // Legacy Actions configurations may identify their adapter only at claim.
  // An advertised workspace is pinned before the task enters the queue.
  const access =
    state.target || source.managedPlanning ? hostedCapabilities(state, source) : undefined
  const run = createTask(
    state,
    project,
    pin,
    {
      provider: state.target?.agent ?? 'Cloud agent',
      target: state.target,
      planner: true,
      workspace: access?.workspace,
    },
    input,
  )
  if (run.target?.agent === 'Claude Code Cloud') {
    if (!source.routine && !state.claudeTrigger)
      throw Error('Configure the Claude Code routine first.')
  } else if (run.target) machineFor(state, run.target)
  state.runs.unshift(run)
  return run
}

// A remote push must be acknowledged before another project revision is
// scheduled. Only one new check per repository is active at a time.
export function advanceReviews(state: Records, source: Source) {
  let changed = false
  for (const prior of state.runs.slice().reverse()) {
    if (
      !prior.refreshPending ||
      prior.status !== 'review' ||
      state.runs.some((r) => r.project === prior.project && busy(r) && !r.waitFor)
    )
      continue
    const { approval, head, version } = prior.refreshPending
    delete prior.refreshPending
    changed = true
    try {
      const p = state.projects.find((p) => p.id === prior.project)
      if (
        !p ||
        p.disconnected ||
        p.github?.branch !== prior.branch ||
        version !== (p.version ?? p.id)
      )
        throw Error('Project changed. Update the review manually.')
      enqueue(
        state,
        p,
        { branch: prior.branch, base: head },
        {
          goal: prior.goal,
          criteria: prior.criteria,
          parent: prior,
          refresh: true,
          after: approval,
        },
        source,
      )
    } catch (error) {
      prior.refreshIssue = (error as Error).message
    }
  }
  return changed
}
// Reserve slots in the same D1 transaction as the change that freed them.
// Publish approved changes first. Within each group, take the oldest runnable
// request, skipping machines that are paused, offline or at capacity.
export async function reserve(state: Records, sandbox: boolean) {
  const starts: { job: Job; repo: string; personal: boolean; secret?: string }[] = []
  // Leave requests queued until the deployment finishes.
  if (held(state.hold)) return { starts }
  const waiting = jobRuns(state)
    .filter((r) => queued(r) && !r.waitFor)
    .reverse()
    .sort((a, b) => Number(b.status === 'publishQueued') - Number(a.status === 'publishQueued'))
  for (const run of waiting) {
    if (state.jobs.length >= (state.parallel ?? 1)) break
    const publish = run.status === 'publishQueued'
    const ticket = state.planning?.find((i) => i.run.id === run.id)
    const project = ticket?.setup ?? state.projects.find((p) => p.id === run.project)
    if (!project) throw Error('Missing project for this job.')
    if (!publish && projectFull(state, project)) continue
    let machine: string | undefined
    if (!publish && run.target && run.target.agent !== 'Claude Code Cloud') {
      const m = state.machines.find((item) => item.id === run.target!.machine)
      if (!m || m.paused || !online(m) || !m.agents.includes(run.target.agent)) continue
      const used = builderSlots(state, m.id)
      if (used >= m.slots) continue
      machine = m.id
    }
    const timeout = run.timeout ?? state.timeout
    const { job, repo, secret } = await createJob(
      {
        pollable: !run.autonomy && !run.discovering,
        run: run.id,
        repositories: run.repositories
          ? pinned(project, run).map(({ repo, rev }) => ({
              path: repo.path,
              write: publish && !!rev.candidate,
            }))
          : undefined,
        role: publish ? 'publish' : 'build',

        machine,
        timeout,
        deadline: Date.now() + 60000 * (publish ? 10 : timeout + 5),
      },
      project.path,
      sandbox,
    )
    if (run.autonomy && !publish) {
      const session = state.autonomy?.sessions.find((s) => s.id === run.autonomy && !s.ended)
      if (!session || session.deadline <= Date.now()) continue
      job.deadline = Math.min(job.deadline, session.deadline)
    }
    run.status = publish ? 'publishing' : 'building'
    if (!publish) run.startedAt ??= Date.now()
    state.jobs.push(job)
    starts.push({
      job,
      repo,
      personal: !!run.target || !!run.refresh || (!!ticket && ticket.kind !== 'refine'),
      secret,
    })
  }
  return { starts }
}
