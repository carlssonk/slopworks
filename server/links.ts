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
import { argv, connection } from './contract.ts'
import { connected } from './projects.ts'
import { keepRegressions } from './proof.ts'
const change = { version: z.string().min(1) }
const id = z.string().min(1)
export const membership = z.discriminatedUnion('action', [
  z.strictObject({
    ...change,
    action: z.literal('details'),
    name: z.string().trim().min(1).max(64),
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
    const next = {
      ...p,
      name: input.name,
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
    if (!fresh) throw Error('Missing repository.')
    if (input.id && (!previous || previous.path !== fresh.path)) throw Error('Unknown repository.')
    if (!input.id) availablePath(state, fresh.path)
    const repo: Repository = {
      ...fresh,
      id: previous?.id ?? fresh.id,
      folder: previous?.folder,
      readOnly: input.readOnly,
    }
    if (previous) {
      checkReleaseBranch(previous, repo)
      repo.guidance = previous.guidance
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
  const next: Project = {
    ...first,
    id: p.id,
    primaryId: first.id,
    name: p.name,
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
function checkReleaseBranch(p: Repository, updated: Repository) {
  const branch = p.github?.branch ?? p.releaseBranch
  if (branch && branch !== (updated.github?.branch ?? updated.releaseBranch))
    throw Error('Release branch changed. Return to ' + branch + ' before updating settings.')
}
export function retainLinks(p: Project, updated: Project) {
  checkReleaseBranch(p, updated)
  if (p.linked?.length)
    throw Error('Edit the project and each repository separately in project settings.')
  return Object.assign(updated, {
    guidance: p.guidance,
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
    throw Error('Repository settings changed. Import the change again.')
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
