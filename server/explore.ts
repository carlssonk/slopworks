import { randomInt } from 'node:crypto'
import { clean, validateProject } from './git.ts'
import { join } from 'node:path'
import { z } from 'zod'
import { directionKey, type Project, type Run, type State } from '../src/model.ts'
import { subscriptionBuilder, type Builder } from './builder.ts'
import { planAcceptance } from './feature.ts'
import { produce } from './pipeline.ts'
import { localVisual } from './local-visual.ts'

const direction = z.string().trim().min(1).max(400)
const connection = z.enum(['default', 'Codex', 'Claude Code'])
const directions = z
  .tuple([direction, direction])
  .refine(
    ([one, two]) => directionKey(one) !== directionKey(two),
    'Choose two different approaches.',
  )

export function createComparison(
  run: Run,
  input: unknown,
  localAgent: State['localAgent'],
  builders?: string[],
): NonNullable<Run['explore']> {
  const agents = z.tuple([connection, connection]).parse(builders ?? ['default', 'default'])
  if (run.provider === 'External agent' && agents.some((agent) => agent !== 'default'))
    throw Error('This runner only supports the configured adapter.')
  const choices = directions.parse(input).map((direction, index) => {
    const agent = agents[index]
    return { direction, exploreAgent: agent === 'default' ? undefined : agent }
  })
  if (randomInt(2)) choices.reverse()
  return {
    localAgent,
    options: choices.map(({ direction, exploreAgent }) => ({
      ...run,
      direction,
      exploreAgent,
      provider: exploreAgent ?? run.provider,
      id: crypto.randomUUID(),
      status: 'queued',
      autoVisualRepair: false,
    })),
  }
}

// A group owns the repository reservation. Only one of its verified children
// can supply a commit, recording, or feedback context for a decision.
export function optionFor(group: Run, id?: string): Run {
  if (!group.explore && !id) return group
  const option = group.explore?.options.find((item) => item.id === id)
  if (
    !option ||
    option.status !== 'review' ||
    !option.candidate ||
    !option.checks?.length ||
    option.base !== group.base ||
    option.project !== group.project ||
    option.branch !== group.branch
  )
    throw Error('Choose a verified alternative from this comparison.')
  return option
}

export function finishComparison(run: Run, error: string) {
  const group = run.explore!
  for (const option of group.options) {
    if (option.status === 'review' || option.status === 'failed') continue
    option.status = 'failed'
    delete option.phase
    delete option.repairReason
    option.error = error
  }
  if (group.options.some((o) => o.status === 'review')) {
    run.status = 'review'
    delete run.error
  } else {
    run.status = 'failed'
    run.error = group.options
      .map((o, i) => (i ? 'B' : 'A') + ' · ' + o.error?.slice(0, 280))
      .join('\n')
  }
}

// Both attempts can finish verification in the same event loop turn.
// Check again immediately before committing the result to the review.
function checkDistinct(options: Run[], option: Run) {
  if (options.some((other) => other.status === 'review' && other.diff === option.diff)) {
    delete option.saved
    throw Error('Both approaches produced identical edits. Retry for another version.')
  }
}
export async function produceComparison(
  project: Project,
  run: Run,
  dir: string,
  signal: AbortSignal,
  builder: Builder,
  reviewer: Builder | undefined,
  save: () => void,
  schedule: (first: () => Promise<void>, second: () => Promise<void>) => Promise<void>,
) {
  const group = run.explore!
  if (project.runner?.kind === 'browser' && !run.requirements) {
    run.phase = 'criteria'
    save()
    run.requirements = await planAcceptance((prompt) => builder.ask!(prompt, signal), project, run)
    delete run.phase
    save()
  }
  function update() {
    run.status = group.options.some((o) => o.status === 'building') ? 'building' : 'verifying'
    save()
  }
  async function attempt(option: Run) {
    signal.throwIfAborted()
    option.status = 'building'
    option.time = Date.now()
    option.requirements = structuredClone(run.requirements)
    update()
    try {
      const timings = await produce(
        project,
        option,
        undefined,
        join(dir, option.id),
        signal,
        option.exploreAgent ? subscriptionBuilder(option.exploreAgent) : builder,
        undefined,
        async (phase) => {
          if (
            phase === 'checkpoint' ||
            (phase === 'verifying' && option.resume === 'verification')
          ) {
            checkDistinct(group.options, option)
            option.saved = { source: option.id, sha: option.candidate! }
          }
          if (phase === 'verifying') {
            option.status = 'verifying'
          } else if (phase !== 'checkpoint') {
            if (phase === 'repair') {
              if (group.correction)
                throw Error('Verification failed. The shared correction was already used.')
              group.correction = option.id
            }
            option.phase = phase
          }
          update()
        },
      )
      if (reviewer)
        option.visual = await localVisual(option, join(dir, option.id), timings, reviewer, signal)
      signal.throwIfAborted()
      checkDistinct(group.options, option)
      option.status = 'review'
    } catch (e) {
      signal.throwIfAborted()
      option.status = 'failed'
      option.error = (e instanceof Error ? e.message : String(e)).slice(0, 600)
    } finally {
      delete option.phase
      delete option.repairReason
      update()
    }
  }
  const [first, second] = group.options.filter((o) => o.status === 'queued')
  if (second)
    await schedule(
      () => attempt(first),
      () => attempt(second),
    )
  else if (first) await attempt(first)
  finishComparison(run, 'Incomplete alternative.')
}

export function prepareRetry(
  run: Run,
  p: Project,
  agent: string,
  settings: Pick<State, 'localAgent' | 'localReviewer'>,
  id?: string,
) {
  const group = run.explore!
  const { base, branch } = clean(p.path)
  if (
    base !== run.base ||
    branch !== run.branch ||
    run.profileVersion !== (p.version ?? p.id) ||
    run.provider !== agent ||
    group.localAgent !== settings.localAgent ||
    run.localReviewer !== settings.localReviewer
  )
    throw Error('The project or connection changed. Start a new comparison.')
  validateProject(p, base)
  const failed = group.options.filter(
    (o) => o.status === 'failed' && (id ? o.id === id : run.status === 'failed'),
  )
  if (!['review', 'failed'].includes(run.status) || !failed.length)
    throw Error('Choose a failed alternative to retry.')
  for (const item of failed) {
    item.attempt = (item.attempt ?? 1) + 1
    item.status = 'queued'
    item.resume = item.saved ? 'verification' : undefined
    delete item.error
    delete item.feature
  }
  delete group.started
  delete run.error
  delete run.dismissed
  run.status = 'queued'
}
