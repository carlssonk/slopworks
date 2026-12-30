import { z } from 'zod'
import {
  busy,
  repoNames,
  repositories,
  type Run,
  type Revision,
  type Project,
  type Repository,
  type State,
} from '../src/model.ts'
import { argv, connection, direction } from './contract.ts'
import { connected } from './projects.ts'
import { keepRegressions } from './proof.ts'
const change = { version: z.string().min(1) }
const id = z.string().min(1)
export const membership = z.discriminatedUnion('action', [
  z.strictObject({
    ...change,
    action: z.literal('details'),
    name: z.string().trim().min(1).max(64),
    instructions: z.string().trim().max(4000),
    goals: direction,
    principles: direction,
  }),
  connection.required().extend({
    ...change,
    action: z.literal('save'),
    id: id.optional(),
    readOnly: z.boolean(),
    keep: z.array(z.uuid()).max(8).optional(),
  }),
  z.strictObject({ ...change, action: z.literal('remove'), id }),
  z.strictObject({ ...change, action: z.literal('access'), id, readOnly: z.boolean() }),
  z.strictObject({ ...change, action: z.literal('integration'), command: argv.optional() }),
  z.strictObject({ ...change, action: z.literal('order'), ids: z.array(id).min(1) }),
])
export const selection = z.array(id).min(1).optional()
function availablePath(state: State, path: string) {
  if (
    state.projects.some(
      (p) =>
        !p.disconnected &&
        repositories(p).some((r) =>
          r.github ? r.path.toLowerCase() === path.toLowerCase() : r.path === path,
        ),
    )
  )
    throw Error('Repository already connected. Disconnect it first.')
}
export function modify(
  state: State,
  project: string,
  input: z.infer<typeof membership>,
  occupied: boolean,
  fresh?: Project,
) {
  const p = connected(state, project)
  if ((p.version ?? p.id) !== input.version)
    throw Error('Project settings changed. Reopen settings.')
  if (
    occupied ||
    state.runs.some((r) => r.project === project && (busy(r) || r.status === 'review'))
  )
    throw Error('Finish the project’s runs and pending reviews first.')
  if (input.action === 'details') {
    const { name, instructions, goals, principles } = input
    const next = {
      ...p,
      name,
      instructions,
      wildcard: goals.length || principles.length ? { goals, principles } : undefined,
      version: crypto.randomUUID(),
    }
    state.projects[state.projects.indexOf(p)] = next
    return next
  }
  let list = repositories(p)
  const previous = 'id' in input ? list.find((r) => r.id === input.id) : undefined
  let integration = p.integration
  if (input.action === 'integration') {
    integration = input.command
  } else if (input.action === 'order') {
    if (input.ids.length !== list.length || new Set(input.ids).size !== list.length)
      throw Error('Invalid repository order.')
    list = input.ids.map((id) => {
      const r = list.find((r) => r.id === id)
      if (!r) throw Error('Unknown repository.')
      return r
    })
  } else if (input.action === 'save') {
    if (!fresh || fresh.repository || p.repository)
      throw Error('Use selected file permissions before linking repositories.')
    if (input.id && (!previous || previous.path !== fresh.path)) throw Error('Unknown repository.')
    if (!input.id) availablePath(state, fresh.path)
    const repo: Repository = {
      ...fresh,
      id: previous?.id ?? fresh.id,
      folder: previous?.folder,
      readOnly: input.readOnly,
      wildcard: undefined,
    }
    if (previous) {
      keepRegressions(repo, previous, input.keep)
      list[list.indexOf(previous)] = repo
    } else list.push(repo)
  } else {
    if (!previous) throw Error('Unknown repository.')
    if (input.action === 'remove') list = list.filter((r) => r !== previous)
    else list[list.indexOf(previous)] = { ...previous, readOnly: input.readOnly }
  }
  if (!list.some((r) => !r.readOnly)) throw Error('Keep at least one writable repository.')
  if (list.length === 1) integration = undefined
  const [first, ...linked] = list
  // Changing the publication order must not replace the owner's project identity.
  const instructions = linked.length
    ? p.instructions
    : [p.instructions, first.instructions].filter(Boolean).join('\n')
  if (instructions && instructions.length > 4000)
    throw Error(
      'Shorten the combined project and repository instructions before removing the last linked repository.',
    )
  const next: Project = {
    ...first,
    id: p.id,
    primaryId: first.id,
    primaryInstructions: linked.length ? first.instructions : undefined,
    name: p.name,
    instructions,
    wildcard: p.wildcard,
    extras: p.extras,
    linked,
    version: crypto.randomUUID(),
    integration,
  }
  // The paths in an integration command must keep referring to the same
  // repositories when two folder names collide and publication order changes.
  if (linked.length) {
    const [main, ...others] = repoNames(next)
    next.folder = main.key
    next.linked = linked.map((repo, i) => ({ ...repo, folder: others[i].key }))
  }
  state.projects[state.projects.indexOf(p)] = next
  return next
}
export function retainLinks(p: Project, updated: Project) {
  if (p.linked?.length)
    throw Error('Edit the project and each repository separately in project settings.')
  return Object.assign(updated, {
    linked: p.linked,
    primaryId: p.primaryId,
    readOnly: p.readOnly,
    integration: p.integration,
  })
}
export function selectedRepos(p: Project, ids?: string[]) {
  const all = repoNames(p)
  const chosen = all.filter((r) => !ids || ids.includes(r.id))
  if ((ids && chosen.length !== ids.length) || !chosen.some((r) => !r.readOnly))
    throw Error('Choose at least one writable repository in this project.')
  if (p.integration && chosen.length !== all.length)
    throw Error('The project integration check needs every repository.')
  return chosen
}
export function pin(
  r: ReturnType<typeof repoNames>[number],
  head: { base: string; branch: string },
): Revision {
  return { id: r.id, key: r.key, readOnly: !!r.readOnly, ...head }
}
export function pinned(p: Project, run: Run) {
  if (!run.repositories?.length || run.profileVersion !== (p.version ?? p.id))
    throw Error('Repository settings changed. Start a new task.')
  const chosen = selectedRepos(
    p,
    run.repositories.map((r) => r.id),
  )
  return chosen.map((repo, i) => {
    const rev = run.repositories![i]
    if (
      repo.id !== rev.id ||
      repo.key !== rev.key ||
      !!repo.readOnly !== rev.readOnly ||
      repo.repository ||
      (rev.readOnly && rev.candidate)
    )
      throw Error('Invalid repository scope.')
    return { repo, rev }
  })
}
export function combinedDiff(pins: Revision[]) {
  return pins
    .filter((r) => r.candidate)
    .map((r) => 'Repository · ' + r.key + ' (' + r.branch + ')\n' + r.diff)
    .join('\n\n')
}
type SourceRow = {
  repo: Repository & { key: string }
  editable: Record<string, string>
  guidance: unknown
  readOnly?: Record<string, string>
}
// Pick whole files round-robin so one large repository cannot consume the
// entire request. A named file, including the discovery evidence, goes first.
function bounded(groups: Record<string, string>[], goal: string, remaining: number) {
  const named = new Set(
    goal.match(/[a-zA-Z0-9_./-]+/g)?.map((s) => s.replace(/^\.\//, '').replace(/\.$/, '')),
  )
  const queues = groups.map((group) => Object.entries(group))
  const items: [string, string][] = []
  for (let i = 0; queues.some((q) => i < q.length); i++)
    for (const q of queues) if (q[i]) items.push(q[i])
  const selected: Record<string, string> = {}
  for (const [path, body] of items.sort(
    ([a], [b]) => Number(named.has(b)) - Number(named.has(a)),
  )) {
    const size = JSON.stringify({ [path]: body }).length
    if (size > remaining) {
      if (named.has(path))
        throw Error('Named files exceed the combined source budget. Narrow this request.')
      continue
    }
    remaining -= size
    selected[path] = body
  }
  return selected
}
export function localQuery(key: string, goal: string) {
  return (
    goal +
    ' ' +
    (goal.match(/[a-zA-Z0-9_./-]+/g) ?? [])
      .filter((s) => s.startsWith(key + '/'))
      .map((s) => s.slice(key.length + 1))
      .join(' ')
  )
}
export function discoveryInputs(rows: SourceRow[], goal: string) {
  const editable: Record<string, string>[] = [],
    read: Record<string, string>[] = [],
    guides: Record<string, unknown> = Object.create(null)
  for (const { repo, editable: source, guidance, readOnly } of rows) {
    guides[repo.key] = {
      guidance,
      instructions: repo.instructions,
      entry: repo.entry,
      runner: repo.runner,
    }
    const qualify = (group: Record<string, string>) =>
      Object.fromEntries(Object.entries(group).map(([file, text]) => [repo.key + '/' + file, text]))
    ;(repo.readOnly ? read : editable).push(qualify(source))
    if (readOnly) read.push(qualify(readOnly))
  }
  const files = bounded(editable, goal, 90000)
  if (!Object.keys(files).length) throw Error('No editable source fits the combined request.')
  return { files, references: bounded(read, goal, 48000), guides }
}
export function branchStatus(run: Run, heads: Revision[]) {
  const changed: string[] = []
  let applied = 0,
    pending = 0
  for (const [i, rev] of run.repositories!.entries()) {
    const head = heads[i]
    if (!head || head.id !== rev.id || head.branch !== rev.branch)
      throw Error('Switch ' + rev.key + ' back to ' + rev.branch + '.')
    if (rev.candidate && rev.candidate === head.base) {
      applied++
      continue
    }
    if (rev.published)
      throw Error(rev.key + ' changed after publication. Check the branch before retrying.')
    if (head.base !== rev.base) changed.push(rev.key)
    if (rev.candidate) pending++
  }
  if (applied && changed.length)
    throw Error(
      'Branches changed during publication. Restore the reviewed revisions before retrying.',
    )
  return { head: !applied || pending ? run.base : run.candidate, changed, applied }
}
export function pendingPublication(r: Run) {
  return r.repositories?.some((x) => x.published)
}
