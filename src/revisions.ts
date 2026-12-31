import type { Run } from './model'

// A retry can reuse a revision number. Only follow verified parent links.
export function revisionHistory(anchor: Run, runs: Run[]): Run[] {
  const verified = runs.filter(
    (r) =>
      r.project === anchor.project &&
      r.checks?.length &&
      ['review', 'revised', 'approved', 'rejected', 'publishing'].includes(r.status),
  )
  const byId = new Map(verified.map((r) => [r.id, r]))
  const children = new Map(verified.map((r) => [r.parent, r]))
  let latest = anchor
  while (latest.status === 'revised') {
    const child = children.get(latest.id)
    if (!child || child.revision !== latest.revision + 1) break
    latest = child
  }
  const history = [latest]
  let current = latest
  while (current.parent) {
    const parent = byId.get(current.parent)
    if (!parent || parent.revision !== current.revision - 1) break
    history.push(parent)
    current = parent
  }
  return history
}
