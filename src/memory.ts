import { directionKey, type State, type Run } from './model.ts'

export type MemoryKind = 'Guidance' | 'Good example' | 'Avoid'
export type MemoryRule = { id: string; kind: MemoryKind; text: string; sources: string[] }
export type MemoryBook = { version: number; rules: MemoryRule[]; dismissed: string[] }
export type Followup = { status: 'kept' | 'regression' | 'reverted'; note: string; time: number }

export function suggestions(state: State, project: string) {
  const book = state.memory?.[project]
  const seen = new Set([
    ...(book?.dismissed ?? []),
    ...(book?.rules.flatMap((r) => r.sources) ?? []),
  ])
  const groups = new Map<
    string,
    { text: string; kind: MemoryKind; event: string; sources: string[] }
  >()
  function offer(run: Run, event: string, kind: MemoryKind, value?: string) {
    const source = run.id + '/' + event
    if (!value?.trim() || seen.has(source)) return
    const text = value.trim().replace(/\s+/g, ' ')
    const key = kind + ' ' + directionKey(text)
    const group = groups.get(key)
    if (group) group.sources.push(source)
    else groups.set(key, { text, kind, event, sources: [source] })
  }
  for (const run of state.runs) {
    if (run.project !== project || run.provider === 'Sample') continue
    if (run.followup?.note)
      offer(
        run,
        run.followup.status,
        run.followup.status === 'kept' ? 'Good example' : 'Avoid',
        run.followup.note,
      )
    if (run.status === 'approved' && (!run.followup || run.followup.status === 'kept'))
      offer(run, 'Approved', 'Good example', run.goal)
    if (run.status === 'rejected') offer(run, 'Rejected', 'Avoid', run.reason)
    if (run.parent && !run.retryOf && !run.visualRepair && !run.rerecord && !run.refresh)
      offer(run, 'Redirected', 'Guidance', run.feedback)
  }
  return [...groups.values()].sort((a, b) => b.sources.length - a.sources.length)
}
export function confirmed(state: State, id: string) {
  return state.memory?.[id]?.rules.map(({ kind, text }) => kind + ' · ' + text) ?? []
}
