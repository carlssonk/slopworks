import type { Progress } from '../src/autopilot.ts'

export const autopilotHelp = `Run Autopilot in your current coding agent. Leave Slopworks running.

  slopworks autopilot start "Make the menu easier to use" --limit 5
  slopworks push --autopilot SESSION_ID --wait --json
  slopworks autopilot next REVIEW_ID_OR_URL "Best next task" "Another option"
  slopworks autopilot status SESSION_ID
  slopworks autopilot stop SESSION_ID [REASON]

Choose --limit N changes, --minutes N, --until HH:MM today or an ISO date
and time. A count and a deadline stop at whichever comes first. Choose
--continuous explicitly to run until stopped. Use --json for agent output.

Build the current task on a separate branch or worktree. Submit its commit,
then recommend 1–3 tasks in priority order. The first is selected. Repeat
until stopped. The CLI never launches an agent or approves a change.`

export function stopTime(minutes?: string, until?: string) {
  if (minutes !== undefined) {
    if (until !== undefined) throw Error('Choose --minutes or --until.')
    const n = Number(minutes)
    if (!Number.isSafeInteger(n) || n < 1) throw Error('Use a positive number of minutes.')
    return Date.now() + n * 60000
  }
  if (until === undefined) return
  const clock = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(until)
  if (clock) return new Date().setHours(Number(clock[1]), Number(clock[2]), 0, 0)
  const time = Date.parse(until)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(until) || !Number.isFinite(time))
    throw Error('Use HH:MM today or an ISO date and time with --until.')
  return time
}

export function sessionId(value?: string) {
  if (!value || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))
    throw Error('Provide an Autopilot session ID.')
  return value.toLowerCase()
}

export function instructions(p: Progress, origin: string) {
  const port = new URL(origin).port
  const suffix = ' --json' + (port === '4317' ? '' : ' --port ' + port)
  const url = p.latest && origin + '/#' + p.latest
  const next =
    p.phase === 'build'
      ? 'Build only the current task on top of ' +
        p.base +
        ' in a separate worktree. Commit it, then run slopworks push --autopilot ' +
        p.id +
        ' --wait' +
        suffix
      : p.phase === 'recommend'
        ? 'Consider the goal and review evidence. Suggest 1–3 useful follow-ups in priority order. Run slopworks autopilot next ' +
          p.latest +
          ' "Best next task" "Another option"' +
          suffix +
          '. Build the first task and repeat.'
        : p.phase === 'verify'
          ? 'Wait for verification. Check slopworks autopilot status ' + p.id + suffix
          : 'Stop work. Return review links, warnings and the stop reason. Leave releases to the reviewer.'
  return { ...p, url, next }
}

export function printProgress(p: ReturnType<typeof instructions>) {
  console.log('Autopilot ' + p.id + ' · ' + (p.reason ?? p.phase))
  console.log(
    p.completed +
      (p.limit ? ' of ' + p.limit : '') +
      ' changes verified' +
      (p.until ? ' · until ' + new Date(p.until).toLocaleString() : ''),
  )
  if (p.url) console.log(p.url)
  if (p.task) console.log(p.task)
  console.log(p.next)
}
