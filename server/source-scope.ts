import type { Project } from '../src/model.ts'

// Vary the starting point for broad discovery without changing the saved file list.
export function rotateSources(paths: string[], id: string) {
  const offset = (parseInt(id.slice(0, 8), 16) || 0) % (paths.length || 1)
  return [...paths.slice(offset), ...paths.slice(0, offset)]
}

// Keep the saved permission list independent of a single model request.
// A path explicitly named by the owner wins over inferred relevance.
function mentions(goal: string) {
  return new Set(
    goal.match(/[a-zA-Z0-9_./-]+/g)?.map((s) => s.replace(/^\.\//, '').replace(/\.$/, '')),
  )
}
export function prioritized(paths: string[], entry: string, goal: string) {
  const mentioned = mentions(goal)
  const priority = (path: string) => (mentioned.has(path) ? 2 : path === entry ? 1 : 0)
  return paths.toSorted((a, b) => priority(b) - priority(a))
}

export function fitSources(
  p: Pick<Project, 'entry' | 'editable'>,
  goal: string,
  ranked: string[],
  read: (path: string) => string,
) {
  const result = new Map<string, string>()
  const named = mentions(goal)
  let remaining = 90000 - 1 // Closing brace. Each file accounts for a comma or opening brace.
  for (const path of prioritized(ranked, p.entry, goal)) {
    const body = read(path)
    const size = JSON.stringify({ [path]: body }).length - 1
    if (size > remaining) {
      if (named.has(path))
        throw Error(
          'Named files exceed the 90,000 character limit. Narrow the request or split large files.',
        )
      continue
    }
    remaining -= size
    result.set(path, body)
  }
  if (!result.size) throw Error('Editable sources exceed the 90,000 character limit.')
  return Object.fromEntries(
    p.editable.filter((path) => result.has(path)).map((path) => [path, result.get(path)!]),
  )
}
