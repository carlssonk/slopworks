import { projectVersion, busy, type Autopilot, type Run, type State } from './model.ts'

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
    if (!project || projectVersion(project) !== pilot.profileVersion)
      return 'Project settings changed'
    if (runs.some((r) => r.status === 'failed')) return 'Verification failed'
    if (runs.some((r) => r.status === 'cancelled')) return 'Verification cancelled'
    if (runs.some((r) => r.status === 'rejected')) return 'Change rejected'
    if (runs.some((r) => r.status === 'revised' || r.changeRequest)) return 'Changes requested'
    if (pilot.limit && completed >= pilot.limit) return 'Change limit reached'
    if (pilot.until && now >= pilot.until) return 'Time limit reached'
    return undefined
  }
  const common = {
    reason: undefined,
    task: undefined,
    id: pilot.id,
    project: pilot.project,
    repository: pilot.repository,
    mode: pilot.mode ?? 'focused',
    goal: pilot.goal,
    selectionReason: pilot.selectionReason,
    limit: pilot.limit,
    until: pilot.until,
    started: pilot.started,
    completed,
    latest: last?.id,
    base: last?.candidate ?? pilot.bases[pilot.repository],
  }
  const reason = stopReason()
  if (reason) return { ...common, phase: 'stopped' as const, reason }
  if (!pilot.goal) return { ...common, phase: 'choose' as const }
  if (last && busy(last)) return { ...common, phase: 'verify' as const, latest: last.id }
  if (last && !suggestions) return { ...common, phase: 'recommend' as const, latest: last.id }
  return { ...common, phase: 'build' as const, task: suggestions?.[0] ?? pilot.goal }
}
export type Progress = ReturnType<typeof progress>

export function recommendationScope(p: Progress) {
  if (p.mode === 'open-ended')
    return 'Open-ended mode. Look across the project for the most valuable next improvements, including outside the initial feature. Respect user constraints and the selected writable repository.'
  return p.goal
    ? 'Focused mode. Keep every suggestion within the original feature described by goal.'
    : 'Focused mode. Keep every suggestion within the feature you choose for the first change.'
}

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
