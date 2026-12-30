import { posix } from 'node:path'
import { clean, inspect, sourceBatch, tree } from './git.ts'
import { fitSources, prioritized, rotateSources } from './source-scope.ts'
import { inventory } from './profile.ts'
import type { ContextFile, ContextPlan, Project } from '../src/model.ts'

export const testing =
  /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\/|(?:^|\/)(?:test_|spec_)|[._-](?:test|spec|tests)\./i
const code =
  /\.(?:[cm]?[jt]sx?|css|scss|less|html|vue|svelte|py|rb|sh|go|rs|java|cpp|c|h|php|lua|swift|kt|sql)$/i
const stop = new Set(
  'the this that then than from when with and are for have should can could would into not our but how add make more less fix bug change improve update new app user users show keep use using want after before without only there their all does any must work page function file feel does player game'.split(
    ' ',
  ),
)
function words(text: string) {
  return (
    text
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu)
      ?.filter((w) => w.length <= 64 && !stop.has(w)) ?? []
  )
}
type Source = {
  path: string
  body: string
  test: boolean
  imports: Set<string>
  bindings: Map<string, Set<string>>
  usedBy: Set<string>
}
type Index = Map<string, Source>

// Resolve only references that end inside this index. No package resolution,
// filesystem traversal or evaluation of project code.
function index(files: Map<string, string>) {
  const graph: Index = new Map()
  for (const [path, body] of files)
    graph.set(path, {
      path,
      body,
      test: testing.test(path),
      imports: new Set(),
      bindings: new Map(),
      usedBy: new Set(),
    })
  for (const source of graph.values()) {
    const link = (spec: string) => {
      const name = spec.split(/[?#]/)[0]
      if (!name || name.includes(':') || name.startsWith('//')) return
      const root = name.startsWith('/') ? '' : posix.dirname(source.path)
      const path = posix.join(root, name.replace(/^\//, ''))
      const stem = path.replace(/\.[cm]?js$/, '')
      const target = [
        path,
        ...[
          '.ts',
          '.tsx',
          '.js',
          '.jsx',
          '.mjs',
          '.py',
          '.css',
          '/index.ts',
          '/index.tsx',
          '/index.js',
        ].map((ext) => stem + ext),
      ].find((p) => graph.has(p))
      if (!target || target === source.path) return
      source.imports.add(target)
      graph.get(target)!.usedBy.add(source.path)
      return target
    }
    for (const match of source.body.matchAll(
      /(?:\bfrom\s*|\b(?:import|require|readFileSync)\s*\(?\s*|\b(?:src|href)\s*=\s*|@import\s+|url\(\s*)["']([^"'\r\n]{1,320})["']/g,
    ))
      link(match[1])
    for (const match of source.body.matchAll(
      /\bimport\s*\{([^{}]{1,2048})\}\s*from\s*["']([^"'\r\n]{1,320})["']/g,
    )) {
      const target = link(match[2])
      if (!target) continue
      const names = source.bindings.get(target) ?? new Set<string>()
      for (const binding of match[1].split(',')) {
        const name = binding.trim().split(/\s+/)[0]
        if (name && name !== 'type') names.add(name)
      }
      source.bindings.set(target, names)
    }
    if (source.path.endsWith('.py'))
      for (const match of source.body.matchAll(/^\s*(?:from|import)\s+\.?([\w.]+)/gm))
        link(match[1].replaceAll('.', '/') + '.py')
  }
  return graph
}
function rank(
  graph: Index,
  goal: string,
  entry: string,
  editable: string[],
  check?: string[],
  hints = new Map<string, string>(),
) {
  const terms = new Set(words(goal).slice(0, 100))
  const frequency = new Map<string, number>()
  const scored = Array.from(graph.values(), (source) => {
    const { path, body } = source
    const names = new Set(words(path))
    let best = 0,
      line = 0,
      offset = 0,
      hit = '',
      position = 0
    const found = new Map<string, number>()
    for (const [i, row] of body.split('\n').entries()) {
      const matches = [...new Set(words(row).filter((w) => terms.has(w)))]
      if (matches.length) {
        for (const word of matches) found.set(word, (found.get(word) ?? 0) + 1)
        const weight =
          matches.length * 5 +
          (/\b(?:function|class|def|addEventListener|onClick|test|describe)\b/i.test(row)
            ? 4
            : /\bconst\b/.test(row)
              ? 2
              : 0) -
          (/^\s*(?:import\b|\/\/|\/\*|\*)/.test(row) ? 4 : 0)
        if (weight > best) {
          best = weight
          line = i + 1
          hit = matches.slice(0, 3).join(', ')
          position = offset + Math.max(0, row.toLowerCase().indexOf(matches[0]))
        }
      }
      offset += row.length + 1
    }
    const filename = [...terms].filter((w) => names.has(w))
    for (const word of new Set([...filename, ...found.keys()]))
      frequency.set(word, (frequency.get(word) ?? 0) + 1)
    const targeted = [...hints].find(([id]) => body.includes(id))
    let score = best * 0.45
    let reason = hit
      ? 'Matches ' + hit
      : filename.length
        ? 'Path matches ' + filename.slice(0, 3).join(', ')
        : ''
    if (targeted) {
      const [id, label] = targeted
      score += 32
      position = body.indexOf(id)
      line = body.slice(0, position).split('\n').length
      reason = 'Visible control “' + label + '” matches ' + id
    }
    return {
      source,
      score,
      reason,
      found,
      filename,
      line: line || undefined,
      position,
      relation: '',
      bonus: 0,
    }
  })
  const rarity = (w: string) => 1 + Math.min(4, Math.log2(graph.size / (frequency.get(w) ?? 1)))
  for (const row of scored) {
    for (const w of row.filename) row.score += rarity(w) * 4
    for (const [w, count] of row.found) row.score += rarity(w) * (1 + Math.min(3, Math.log2(count)))
  }
  // A large project can have entire directories of plans and examples that repeat
  // the goal. Prefer matching implementations connected to the entry point.
  if (!editable.length && terms.size) {
    const reachable = new Set([entry])
    for (const path of reachable)
      for (const dependency of graph.get(path)?.imports ?? []) reachable.add(dependency)
    for (const row of scored) {
      const { path, test } = row.source
      if (test || !reachable.has(path) || !row.score) continue
      const basename = words(posix.basename(path))
      row.score += 24
      for (const word of row.filename) if (basename.includes(word)) row.score += 4 * rarity(word)
    }
  }
  const compare = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.score + b.bonus - a.score - a.bonus || a.source.path.localeCompare(b.source.path)
  const byPath = new Map(scored.map((row) => [row.source.path, row]))
  const seeds = scored
    .filter((r) => !r.source.test && r.score > 0)
    .sort(compare)
    .slice(0, 3)
  const anchors = [
    ...new Set([
      ...(editable.length ? editable : seeds.slice(0, 1).map((r) => r.source.path)),
      entry,
    ]),
  ]
  for (const [i, anchor] of anchors.entries()) {
    const node = graph.get(anchor)
    if (!node) continue
    function relate(path: string, relation: string, weight: number) {
      const row = byPath.get(path)!
      const bonus = weight / (1 + i * 0.55)
      if (row.bonus >= bonus) return
      row.bonus = bonus
      row.relation = relation
    }
    for (const path of node.imports) {
      relate(path, 'Referenced by ' + anchor, 26)
      for (const other of graph.get(path)!.imports)
        if (other !== anchor) relate(other, 'Referenced by ' + path, 12)
    }
    for (const path of node.usedBy)
      relate(path, 'References ' + anchor, !editable.length || graph.get(path)!.test ? 26 : 14)
    const stem = posix.basename(anchor, posix.extname(anchor))
    if (stem.length >= 3 && !['index', 'main', 'app'].includes(stem))
      for (const row of scored)
        if (row.source.test && posix.basename(row.source.path).includes(stem + '.'))
          relate(row.source.path, 'Test for ' + anchor, 22)
  }
  for (const row of scored) {
    if (row.source.path === entry && !row.reason) row.reason = 'Project entry point'
    if (row.source.test && row.filename.length && !row.relation) {
      for (const [path, names] of row.source.bindings) {
        const shared = [...names].find(
          (name) =>
            words(name).some((term) => row.filename.includes(term)) &&
            editable.some((edit) => graph.get(edit)!.bindings.get(path)?.has(name)),
        )
        if (shared) {
          row.relation = 'Also imports ' + shared + ' from ' + path
          break
        }
      }
    }
    if (check?.includes(row.source.path)) {
      row.relation = 'Configured project check'
      row.bonus += 30
    }
  }
  return scored.sort(compare)
}
type Ranked = ReturnType<typeof rank>[number]
function describe(row: Ranked, access: ContextFile['access']): ContextFile {
  const { source, line, reason, relation } = row
  return {
    path: source.path,
    access,
    line,
    test: source.test || undefined,
    reason:
      [reason, relation].filter(Boolean).join(' · ') ||
      (access === 'edit' ? 'Approved edit target' : 'Approved reference'),
  }
}
function excerpt(row: Ranked, size: number) {
  const { body } = row.source
  const start = Math.max(0, Math.min(body.length - size, row.position - Math.floor(size / 3)))
  return body.slice(start, start + size)
}

// Reserve space for related checks and the implementation's direct
// dependencies even when a shared module has hundreds of consumers.
function selectReads(rows: Ranked[]) {
  const tests = rows.filter((row) => row.source.test).slice(0, 3)
  const sources = rows.filter((row) => !row.source.test)
  const direct = sources.filter((row) => row.bonus >= 20).slice(0, 4)
  return [...new Set([...tests, ...direct, ...sources])].slice(0, 10)
}

const cache = new WeakMap<Project, { key: string; graph: Index }>()
export function projectContext(p: Project, base: string, goal: string, rotation?: string) {
  if (p.repository) {
    const readOnly = new Set(p.contextFiles)
    p = {
      ...p,
      editable: inventory(tree(p.path, base)).files.filter((path) => !readOnly.has(path)),
    }
  }
  if (p.repository && rotation) p = { ...p, editable: rotateSources(p.editable, rotation) }
  const key = JSON.stringify([p.path, base, p.version, p.editable, p.contextFiles])
  // A single batch must fit the Git reader even at the per-file size limit.
  // For large trees, reserve the explicitly selected references first.
  const paths = [...(p.contextFiles ?? []), ...p.editable]
  let map = cache.get(p)
  if (map?.key !== key) {
    const entries = tree(p.path, base)
    const allowed = new Set(inventory(entries).files)
    if (paths.some((path) => !allowed.has(path)))
      throw Error('Project access changed. Check project settings.')
    // git cat-file --batch includes the object ID and a header per blob.
    const sizes = new Map(entries.map((f) => [f.path, f.size + 64]))
    let budget = 18_000_000
    if (paths.reduce((sum, path) => sum + sizes.get(path)!, 0) > budget) {
      const first = [...(p.contextFiles ?? []), ...prioritized(p.editable, p.entry, goal)]
      paths.length = 0
      for (const path of first) {
        const size = sizes.get(path)!
        if (size > budget) continue
        paths.push(path)
        budget -= size
      }
    }
    const graph = index(sourceBatch(p.path, base, paths))
    if (graph.size !== paths.length)
      throw Error('Binary files cannot be included in project context.')
    map = { key, graph }
    if (paths.length === p.editable.length + (p.contextFiles?.length ?? 0)) cache.set(p, map)
  }
  const terms = new Set(words(goal))
  const hints = new Map<string, string>()
  if (p.shareRuntime)
    for (const control of p.controls ?? []) {
      if (!words(control.label).some((word) => terms.has(word))) continue
      for (const id of control.identifiers) if (hints.size < 12) hints.set(id, control.label)
    }
  const allowed = new Set(p.editable)
  const anchors = p.editable.length <= 12 ? p.editable : []
  const ranked = rank(map.graph, goal, p.entry, anchors, p.runner?.check, hints)
  const graph = map.graph
  const editable = fitSources(
    p,
    goal,
    goal
      ? ranked.filter((r) => allowed.has(r.source.path)).map((r) => r.source.path)
      : p.editable.filter((path) => graph.has(path)),
    (path) => graph.get(path)!.body,
  )
  const files: ContextFile[] = ranked
    .filter((r) => Object.hasOwn(editable, r.source.path))
    .map((r) => describe(r, 'edit'))
  const pick = (rows: Ranked[]) => {
    const reads = rows.filter((r) => !allowed.has(r.source.path))
    const relevant = reads.filter((r) => r.score + r.bonus > 0 || r.source.path === p.entry)
    return relevant.length ? selectReads(relevant) : reads.slice(0, 2)
  }
  const chosen = pick(ranked)
  const readOnly: Record<string, string> = Object.create(null)
  let budget = 48000
  for (const [i, row] of chosen.entries()) {
    const size = Math.min(12000, Math.floor(budget / (chosen.length - i)))
    const text = excerpt(row, size)
    readOnly[row.source.path] = text
    budget -= text.length
    files.push(describe(row, 'read'))
  }
  for (const path of p.guidance ?? [])
    files.push({ path, access: 'guide', reason: 'Project guidance' })
  const plan: ContextPlan = {
    base,
    entry: p.entry,
    files,
    scanned: paths.length,
    check: p.runner?.check,
  }
  if (p.shareRuntime && p.controls) {
    const before = pick(rank(map.graph, goal, p.entry, anchors, p.runner?.check)).map(
      (r) => r.source.path,
    )
    const after = Object.keys(readOnly)
    plan.runtime = {
      matched: [...new Set(hints.values())],
      added: after.filter((path) => !before.includes(path)),
      omitted: before.filter((path) => !after.includes(path)),
    }
  }
  return { plan, readOnly, editable }
}

// A separate, explicit scan in Settings. Only paths and reasons are
// returned, never a new permission grant. Saving the reviewed draft does that.
export function discoverContext(input: {
  path: string
  base: string
  goal: string
  entry: string
  staticSite: boolean
  readOnly: string[]
}): ContextPlan {
  const scan = inspect(input.path, input.entry)
  if (scan.base !== input.base || !scan.files.includes(input.entry))
    throw Error('Project changed. Inspect it again.')
  const plan = discoverAt({ ...input, path: scan.path })
  if (clean(scan.path).base !== scan.base) throw Error('Project changed. Inspect it again.')
  return plan
}

export function discoverAt(input: Parameters<typeof discoverContext>[0]): ContextPlan {
  const files = inventory(tree(input.path, input.base)).files
  if (!files.includes(input.entry)) throw Error('Project changed. Inspect it again.')
  const eligible = files.filter((path) => code.test(path))
  if (eligible.length > 1500)
    throw Error('Too many files for a scan. Choose project files manually.')
  const graph = index(sourceBatch(input.path, input.base, eligible))
  const ranked = rank(graph, input.goal, input.entry, [])
  const proposed: ContextFile[] = []
  let budget = 85000
  const candidates = ranked
    .filter(
      ({ source, score }) =>
        score > 0 &&
        !source.test &&
        !input.readOnly.includes(source.path) &&
        (!input.staticSite || /\.(css|html)$/.test(source.path)),
    )
    .sort((a, b) => b.score - a.score)
  let primary: Ranked | undefined
  for (const row of candidates) {
    const { path, body } = row.source
    if (
      primary &&
      (row.score < primary.score * 0.5 ||
        (!primary.source.imports.has(path) && !primary.source.usedBy.has(path)))
    )
      continue
    const size = JSON.stringify({ [path]: body }).length
    if (size > budget) continue
    primary ??= row
    budget -= size
    proposed.push(describe(row, 'edit'))
    if (proposed.length >= 3) break
  }
  if (!proposed.length)
    throw Error('No matching editable source found. Try a control name, file or behavior.')
  const edits = proposed.map((f) => f.path)
  const reads = rank(graph, input.goal, input.entry, edits).filter((r) => {
    if (edits.includes(r.source.path)) return false
    // Prefer a test of a direct dependency to an unrelated test that
    // happens to use words like "start" and "join".
    if (r.source.test && !r.relation && !r.filename.length && r.found.size < 2) return false
    return r.score + r.bonus > 0 || r.source.path === input.entry
  })
  const suggestions = reads.some((r) => r.source.test && r.relation)
    ? reads.filter((r) => !r.source.test || r.relation)
    : reads
  for (const row of selectReads(suggestions)) proposed.push(describe(row, 'read'))
  return { base: input.base, entry: input.entry, files: proposed, scanned: graph.size }
}
