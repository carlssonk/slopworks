import { busy, type Autopilot, type Run, type State } from './model.ts'

// Derive the next permitted action from committed reviews. Reloading the
// feed or restarting the server cannot launch a second task.
export function progress(state: State, pilot: Autopilot, now = Date.now()) {
  const runs = state.runs.filter((r) => r.autopilot?.id === pilot.id)
  const last = runs[0]
  const project = state.projects.find((p) => p.id === pilot.project && !p.disconnected)
  const completed = runs.filter((r) => r.delivered).length
  const suggestions = last?.autopilot?.suggestions
  function stopReason() {
    if (pilot.stopped) return pilot.stopped
    if (!project || (project.version ?? project.id) !== pilot.profileVersion)
      return 'Project settings changed'
    if (runs.some((r) => r.status === 'failed')) return 'Verification failed'
    if (runs.some((r) => r.status === 'cancelled')) return 'Verification cancelled'
    if (runs.some((r) => r.status === 'rejected')) return 'Change rejected'
    if (runs.some((r) => r.status === 'revised' || r.changeRequest)) return 'Changes requested'
    if (pilot.limit && completed >= pilot.limit) return 'Change limit reached'
    if (pilot.until && now >= pilot.until) return 'Time limit reached'
  }
  const reason = stopReason()
  const phase = reason
    ? 'stopped'
    : last && busy(last)
      ? 'verify'
      : last && !suggestions
        ? 'recommend'
        : 'build'
  return {
    id: pilot.id,
    project: pilot.project,
    repository: pilot.repository,
    goal: pilot.goal,
    limit: pilot.limit,
    until: pilot.until,
    started: pilot.started,
    completed,
    phase,
    reason,
    latest: last?.id,
    base: last?.candidate ?? pilot.bases[pilot.repository],
    task: phase === 'build' ? (suggestions?.[0] ?? pilot.goal) : undefined,
  }
}
export type Progress = ReturnType<typeof progress>

// Keep newest groups first but show the changes in each group in release order.
export function reviewOrder(open: Run[]) {
  const groups = new Map<string, Run[]>()
  for (const run of open) {
    const key = run.autopilot?.id ?? run.id
    const group = groups.get(key)
    if (group) group.push(run)
    else groups.set(key, [run])
  }
  return [...groups.values()].flatMap((runs) => runs.reverse())
}

export function prerequisite(run: Run, runs: Run[]) {
  const previous = run.autopilot?.previous
  if (!previous) return
  const before = runs.find((r) => r.id === previous && r.project === run.project)
  if (before?.status === 'approved') return
  return before?.status === 'review'
    ? 'Approve change ' + before.autopilot?.step + ' first'
    : 'The previous change needs a new review'
}
