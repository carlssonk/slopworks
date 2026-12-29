import type { Idea } from '../server/standing.ts'
import { directionKey, type State } from './model.ts'

export type Entry = { idea: Idea; session: string; time: number; base?: string; branch?: string }
export type IdeaGroup = { first: Entry; entries: Entry[]; version: number }

// Identical observations and repeated objectives are grouped within one project.
// Original findings remain attached to their own sessions for audit and review.
export function inbox(state: Pick<State, 'autonomy'>, project: string) {
  const groups = new Set<Entry[]>()
  const byKey = new Map<string, Entry[]>()
  const plans = new Map(state.autonomy?.plans.map((p) => [p.id, p]))
  for (const s of state.autonomy?.sessions ?? []) {
    for (const finding of s.findings) {
      if (finding.project !== project) continue
      for (const idea of finding.ideas) {
        const row = {
          idea,
          session: s.id,
          time: s.started,
          base: finding.base,
          branch: plans.get(s.plan)?.branches[project],
        }
        const keys = ['goal/' + directionKey(idea.goal), 'source/' + idea.file + '\n' + idea.quote]
        const [one, two] = keys.map((k) => byKey.get(k))
        const group = one ?? two ?? []
        if (one && two && one !== two) {
          one.push(...two)
          groups.delete(two)
          for (const [key, value] of byKey) if (value === two) byKey.set(key, one)
        }
        group.push(row)
        groups.add(group)
        for (const key of keys) byKey.set(key, group)
      }
    }
  }
  return [...groups]
    .map((entries) => {
      const first = entries
        .slice()
        .sort(
          (a, b) =>
            Number(!!b.idea.run) - Number(!!a.idea.run) ||
            (b.idea.version ?? 0) - (a.idea.version ?? 0) ||
            b.time - a.time,
        )[0]
      return { first, entries, version: Math.max(...entries.map((e) => e.idea.version ?? 0)) }
    })
    .sort(compareIdeas)
}

export function compareIdeas(a: IdeaGroup, b: IdeaGroup) {
  return (
    Number(!!b.first.idea.priority) - Number(!!a.first.idea.priority) ||
    b.first.idea.score - a.first.idea.score ||
    b.first.time - a.first.time
  )
}

export function bucket(idea: Idea) {
  return idea.run ? 'Started' : idea.dismissed ? 'Dismissed' : idea.deferred ? 'Deferred' : 'Open'
}
