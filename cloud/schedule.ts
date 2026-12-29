import { pinned } from '../server/links.ts'
import { pinProof } from '../server/proof.ts'
import { dependencies } from '../server/review-queue.ts'
import { busy, projectFull } from '../src/model.ts'
import { pinPreferences } from '../server/preferences.ts'
import { pinMemory } from '../server/memory.ts'
import { pinVisualRepair } from '../server/visual.ts'
import { online, queued, type Run } from '../src/model.ts'
import type { Records } from './database.ts'
import { digest, machineFor, randomToken } from './personal.ts'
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

export function enqueue(state: Records, run: Run, routine: boolean) {
  const project = state.projects.find((p) => p.id === run.project)
  if (!run.refresh && project?.runner?.kind !== 'cli') run.reviewer = state.reviewer
  run.profileVersion = project?.version ?? run.project
  if (project?.repository) run.repository = true
  if (!run.refresh) {
    run.target = state.target
    run.provider = run.target?.agent ?? 'Cloud agent'
    if (run.target?.agent === 'Claude Code Cloud') {
      if (!routine) throw new Error('Configure the Claude Code routine first.')
    } else if (run.target) machineFor(state, run.target)
  }
  if (run.refresh || run.rerecord) run.native = parentRun(state, run)?.native
  else if (
    !run.discovering &&
    run.resume !== 'verification' &&
    run.target &&
    run.target.agent !== 'Codex Cloud'
  ) {
    const capable =
      run.target.machine === 'routine'
        ? state.claudeProbe?.status === 'passed' && state.claudeProbe.native
        : state.machines.find((m) => m.id === run.target!.machine)?.native
    if (capable) run.native = true
  }
  if (run.repository && run.target && !run.native && run.target.agent !== 'Claude Code Cloud')
    throw Error('Select Claude Code Cloud or update your paired runner to use repository access.')
  pinPreferences(state, run)
  const prior =
    run.retryOf ?? (run.visualRepair || run.refresh || run.rerecord ? run.parent : undefined)
  pinMemory(
    state,
    run,
    prior ? state.runs.find((r) => r.id === prior && r.project === run.project) : undefined,
  )
  if (!run.repositories) pinVisualRepair(state, run)
  run.dependsOn = dependencies(state, run.project, run.branch, run.base)
  run.timeout ??= state.timeout
  run.status = 'queued'
  state.runs.unshift(run)
}

// A remote push must be acknowledged before another project revision is
// scheduled. Only one new check per repository is active at a time.
export function advanceReviews(state: Records, routine: boolean) {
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
      const { branch, project, goal, criteria, provider, recording, defect } = prior
      const next: Run = {
        id: crypto.randomUUID(),
        time: Date.now(),
        branch,
        project,
        goal,
        criteria,
        provider,
        recording,
        defect,
        base: head,
        status: 'queued',
        revision: prior.revision + 1,
        parent: prior.id,
        refresh: true,
        afterApproval: approval,
      }
      pinProof(p, next, prior.proof)
      enqueue(state, next, routine)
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
  const waiting = jobRuns(state)
    .filter((r) => queued(r) && !r.waitFor)
    .reverse()
    .sort((a, b) => Number(b.status === 'publishQueued') - Number(a.status === 'publishQueued'))
  for (const run of waiting) {
    if (state.jobs.length >= (state.parallel ?? 1)) break
    const publish = run.status === 'publishQueued'
    if (
      !publish &&
      projectFull(
        state,
        state.projects.find((p) => p.id === run.project)!,
      )
    )
      continue
    let machine: string | undefined
    if (!publish && run.target && run.target.agent !== 'Claude Code Cloud') {
      const m = state.machines.find((item) => item.id === run.target!.machine)
      if (!m || m.paused || !online(m) || !m.agents.includes(run.target.agent)) continue
      const used = builderSlots(state, m.id)
      if (used >= m.slots) continue
      machine = m.id
    }
    const timeout = run.timeout ?? state.timeout
    const job: Job = {
      id: crypto.randomUUID(),
      run: run.id,
      repositories: run.repositories
        ? pinned(
            state.projects.find((p) => p.id === run.project)!,
            run,
          ).map(({ repo, rev }) => ({ path: repo.path, write: publish && !!rev.candidate }))
        : undefined,
      role: publish ? 'publish' : 'build',
      claimed: false,
      machine,
      timeout,
      deadline: Date.now() + 60000 * (publish ? 10 : timeout + 5),
    }
    if (run.autonomy && !publish) {
      const session = state.autonomy?.sessions.find((s) => s.id === run.autonomy && !s.ended)
      if (!session || session.deadline <= Date.now()) continue
      job.deadline = Math.min(job.deadline, session.deadline)
    }
    const secret = sandbox ? randomToken() : undefined
    if (secret) job.digest = await digest(secret)
    run.status = publish ? 'publishing' : 'building'
    if (!publish) run.startedAt ??= Date.now()
    state.jobs.push(job)
    starts.push({
      job,
      repo: job.repositories?.[0]?.path ?? state.projects.find((p) => p.id === run.project)!.path,
      personal: !!run.target || !!run.refresh,
      secret,
    })
  }
  return { starts }
}
