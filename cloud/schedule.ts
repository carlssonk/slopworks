import { pinPreferences } from '../server/preferences.ts'
import { pinVisualRepair } from '../server/visual.ts'
import { online, queued, type Run } from '../src/model.ts'
import type { Records } from './database.ts'
import { digest, machineFor, randomToken } from './personal.ts'
import type { Job } from './protocol.ts'

export function enqueue(state: Records, run: Run, routine: boolean) {
  const project = state.projects.find((p) => p.id === run.project)
  if ((!run.refresh || run.studio) && project?.runner?.kind !== 'cli') run.reviewer = state.reviewer
  run.profileVersion = project?.version ?? run.project
  if (project?.repository) {
    if (!run.refresh && state.target?.agent !== 'Claude Code Cloud')
      throw new Error(
        'Select Claude Code Cloud in Agents or disable repository access for this project.',
      )
    run.repository = true
  }
  if (!run.refresh || run.studio) {
    run.target = state.target
    run.provider = run.target?.agent ?? 'Cloud agent'
    if (run.target?.agent === 'Claude Code Cloud') {
      if (!routine) throw new Error('Configure the Claude Code routine first.')
    } else if (run.target) machineFor(state, run.target)
  }
  pinPreferences(state, run)
  pinVisualRepair(state, run)
  run.timeout ??= state.timeout
  run.status = 'queued'
  state.runs.unshift(run)
}

// Reserve slots in the same D1 transaction as the change that freed them.
// Publish approved changes first. Within each group, take the oldest runnable
// request, skipping machines that are paused, offline or at capacity.
export async function reserve(state: Records, sandbox: boolean) {
  const starts: { job: Job; repo: string; personal: boolean; secret?: string }[] = []
  const waiting = state.runs
    .filter(queued)
    .reverse()
    .sort((a, b) => Number(b.status === 'publishQueued') - Number(a.status === 'publishQueued'))
  for (const run of waiting) {
    if (state.jobs.length >= (state.parallel ?? 1)) break
    const publish = run.status === 'publishQueued'
    let machine: string | undefined
    if (!publish && run.target && run.target.agent !== 'Claude Code Cloud') {
      const m = state.machines.find((item) => item.id === run.target!.machine)
      if (!m || m.paused || !online(m) || !m.agents.includes(run.target.agent)) continue
      // Studio returns to the same machine for review and a possible correction.
      // Hold its slot until the job finishes. Solo keeps its existing handoff rule.
      const used = state.jobs.filter(
        (j) => j.machine === m.id && (j.studio || j.handoff !== 'ready'),
      ).length
      if (used >= m.slots) continue
      machine = m.id
    }
    const timeout = run.timeout ?? state.timeout
    const job: Job = {
      id: crypto.randomUUID(),
      run: run.id,
      role: publish ? 'publish' : 'build',
      claimed: false,
      machine,
      timeout,
      deadline: Date.now() + 60000 * (publish ? 10 : timeout + 5),
    }
    if (run.studio && !publish) {
      job.studio = {}
      run.studio.started = Date.now()
    }
    const secret = sandbox ? randomToken() : undefined
    if (secret) job.digest = await digest(secret)
    run.status = publish ? 'publishing' : 'building'
    state.jobs.push(job)
    starts.push({
      job,
      repo: state.projects.find((p) => p.id === run.project)!.path,
      personal: !!run.target || !!run.refresh,
      secret,
    })
  }
  return starts
}
