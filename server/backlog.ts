import { permitted } from '../src/model.ts'
import { z } from 'zod'
import type { Project, Run, State } from '../src/model.ts'
import { inbox, type IdeaGroup } from '../src/ideaGroups.ts'
import { discoveryRequirements } from './standing.ts'
import { objectiveGoal } from './contract.ts'

const key = z.strictObject({ id: z.uuid(), version: z.number().int().nonnegative() })
const operation = z.discriminatedUnion('action', [
  key.extend({ action: z.enum(['defer', 'dismiss', 'reopen', 'prioritize', 'unprioritize']) }),
  key.extend({
    action: z.literal('refine'),
    goal: objectiveGoal,
    test: z.string().trim().min(1).max(512),
    interactive: z.boolean(),
  }),
  key.extend({ action: z.literal('promote'), projectVersion: z.string(), connection: z.string() }),
])
export function changeIdeas(state: State, project: string, input: unknown) {
  const cmd = operation.parse(input)
  const group = inbox(state, project).find((g) => g.first.idea.id === cmd.id)
  if (!group || group.version !== cmd.version || group.entries.some((e) => e.idea.run))
    throw Error('This suggestion changed. Reopen Ideas.')
  if (cmd.action === 'promote') {
    if (group.first.idea.dismissed || group.first.idea.deferred)
      throw Error('Reopen the suggestion first.')
    return { group, connection: cmd.connection, projectVersion: cmd.projectVersion }
  }
  for (const { idea } of group.entries) {
    switch (cmd.action) {
      case 'defer':
      case 'dismiss':
      case 'reopen':
        idea.deferred = cmd.action === 'defer'
        idea.dismissed = cmd.action === 'dismiss'
        break
      case 'prioritize':
      case 'unprioritize':
        idea.priority = cmd.action === 'prioritize'
        break
      case 'refine':
        idea.draft = { goal: cmd.goal, test: cmd.test, interactive: cmd.interactive }
        break
    }
    idea.version = group.version + 1
  }
}

export function dismissGroup(state: State, id: string) {
  for (const p of state.projects) {
    const group = inbox(state, p.id).find((g) => g.entries.some((e) => e.idea.id === id))
    if (group) {
      if (group.entries.some((e) => e.idea.run)) break
      changeIdeas(state, p.id, {
        action: 'dismiss',
        id: group.first.idea.id,
        version: group.version,
      })
      return
    }
  }
  throw Error('Only suggestions can be dismissed.')
}

export type Promotion = NonNullable<ReturnType<typeof changeIdeas>>
export function promotion(plan: Promotion, p: Project, connection: string, branch: string) {
  const { first } = plan.group
  if (
    plan.connection !== connection ||
    plan.projectVersion !== (p.version ?? p.id) ||
    p.disconnected ||
    p.repository ||
    (!p.linked?.length && (p.runner?.kind !== 'browser' || p.runner.web)) ||
    !first.base ||
    first.branch !== branch ||
    !permitted(p).includes(first.idea.file) ||
    first.idea.reason.startsWith('Outside permitted files')
  )
    throw Error(
      'Project, connection or file permissions changed. Discover fresh evidence before building.',
    )
  const { goal, test, interactive } = first.idea.draft ?? first.idea
  return {
    goal,
    requirements: first.idea.draft
      ? [{ label: test, interactive }]
      : discoveryRequirements(first.idea),
    idea: {
      id: first.idea.id,
      session: first.session,
      file: first.idea.file,
      quote: first.idea.quote,
      base: first.base,
    },
  }
}

export function recheckIdea(source: NonNullable<Run['idea']>, files: Record<string, string>) {
  if (!Object.hasOwn(files, source.file) || !files[source.file].includes(source.quote))
    throw Error(
      'Stale evidence. The quoted text is no longer in the permitted file. Discover fresh evidence before building.',
    )
}
export function linkIdea(group: IdeaGroup, id: string) {
  for (const { idea } of group.entries) {
    idea.run = id
    idea.version = group.version + 1
  }
}
