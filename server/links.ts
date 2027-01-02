import { z } from 'zod'
import {
  projectVersion,
  busy,
  repoNames,
  repositories,
  type Run,
  type Revision,
  type Project,
  type Repository,
  type State,
} from '../src/model.ts'
import { argv, setup } from './contract.ts'
import { connected, ensureAvailable } from './projects.ts'
import { keepRegressions } from './proof.ts'
const change = { version: z.string().min(1) }
const id = z.string().min(1)
export const membership = z.discriminatedUnion('action', [
  z.strictObject({
    ...change,
    action: z.literal('details'),
    name: z.string().trim().min(1).max(64),
  }),
  setup.extend({
    ...change,
    action: z.literal('save'),
    id: id.optional(),
    readOnly: z.boolean(),
  }),
  z.strictObject({ ...change, action: z.literal('remove'), id }),
  z.strictObject({ ...change, action: z.literal('access'), id, readOnly: z.boolean() }),
  z.strictObject({ ...change, action: z.literal('integration'), command: argv.optional() }),
  z.strictObject({ ...change, action: z.literal('order'), ids: z.array(id).min(1) }),
])
export type Membership = z.input<typeof membership>

export function modify(
  state: State,
  project: string,
  input: z.infer<typeof membership>,
  fresh?: Project,
) {
  const p = connected(state, project)
  if (projectVersion(p) !== input.version) throw Error('Project settings changed. Reopen settings.')
  if (state.runs.some((r) => r.project === project && (busy(r) || r.status === 'review')))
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
    if (!input.id) ensureAvailable(state, fresh)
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
export function replaceSettings(state: State, p: Project, updated: Project, keep?: string[]) {
  if (state.runs.some((r) => r.project === p.id && busy(r)))
    throw Error('Wait for verification to finish.')
  checkReleaseBranch(p, updated)
  if (p.linked?.length)
    throw Error('Edit the project and each repository separately in project settings.')
  Object.assign(updated, {
    guidance: p.guidance,
    linked: p.linked,
    primaryId: p.primaryId,
    readOnly: p.readOnly,
    integration: p.integration,
  })
  keepRegressions(updated, p, keep)
  state.projects[state.projects.indexOf(p)] = updated
  return updated
}
export function pin(
  r: ReturnType<typeof repoNames>[number],
  head: { base: string; branch: string },
): Revision {
  return { id: r.id, key: r.key, readOnly: !!r.readOnly, ...head }
}
export function pinned(p: Project, run: Run) {
  const pins = run.repositories
  if (!pins?.length || run.profileVersion !== projectVersion(p))
    throw Error('Repository settings changed. Import the change again.')
  const repos = repoNames(p)
  const ids = new Set(pins.map((rev) => rev.id))
  const chosen = repos.filter((repo) => ids.has(repo.id))
  if (chosen.length !== pins.length || !chosen.some((repo) => !repo.readOnly))
    throw Error('Choose at least one writable repository in this project.')
  if (p.integration && chosen.length !== repos.length)
    throw Error('The project integration check needs every repository.')
  return chosen.map((repo, i) => {
    const rev = pins[i]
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
  if (!run.repositories) throw Error('Missing repository revisions.')
  const changed: string[] = []
  let applied = 0,
    pending = 0
  for (const [i, rev] of run.repositories.entries()) {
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
