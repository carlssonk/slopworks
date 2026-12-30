import { hostedCapabilities } from './capabilities.ts'
import { z } from 'zod'
import { online, type Project, type Run, type Target } from '../src/model.ts'
import { connected } from '../server/projects.ts'
import { planningAnswer, refineRequest } from '../server/planning.ts'
import {
  canPlan,
  checkOpinion,
  inspectionMinutes,
  contextRequest,
  findFilesRequest,
  opinionRequest,
  opinionVerdict,
  preferencesFor,
  previewable,
  previewRequest,
  testRequest,
  type InspectionRequest,
  type OpinionRequest,
} from '../server/inspection.ts'
import { configure } from '../server/profile.ts'
import { keepRegressions } from '../server/proof.ts'
import { pathRule } from '../server/contract.ts'
import { credential, reserved } from './autonomy.ts'
import { remoteHead } from './links.ts'
import type { Records } from './database.ts'
import type { Source } from './github.ts'
import { machineFor } from './personal.ts'

// Inspection records are private, expire, and cannot be promoted or published.
// Drop the question and conversation on claim. Only the requesting browser
// receives the answer, and screenshots live in private object storage.
export type Planning = {
  run: Run
  kind: InspectionRequest['kind']
  request?: InspectionRequest
  setup?: Project
  opinion?: { id: string; input: OpinionRequest }
  context: string
  chat?: boolean
  interview?: boolean
  screenshot?: string
  answer?: object
  expires: number
}

export function reviewerTarget(state: Records, agent: OpinionRequest['agent']): Target | undefined {
  const available = state.machines.filter((m) => online(m) && !m.paused && m.agents.includes(agent))
  const machine =
    available.find((m) => m.id === state.reviewer?.machine) ??
    available.find((m) => m.id === state.target?.machine) ??
    available[0]
  if (machine) return { machine: machine.id, agent }
  if (agent === 'Claude Code' && state.claudeProbe?.status === 'passed')
    return { machine: 'routine', agent: 'Claude Code Cloud' }
}

function context(state: Records, source: Source, p: Project, kind: Planning['kind']) {
  const project = p.id
  const planning = kind === 'refine' || kind === 'preview'
  const access = hostedCapabilities(state, source)
  if (!p.github || (planning && !canPlan(state, p, access, reserved(state, project), kind)))
    throw Error('Project or agent unavailable. Reopen the task.')
  return JSON.stringify([
    p.version ?? p.id,
    p.github.branch,
    planning ? credential(state, source) : undefined,
    planning ? access.planning : undefined,
    planning ? state.memory?.[project]?.version : undefined,
    planning ? state.preferences?.[project]?.version : undefined,
  ])
}

export function subject(state: Records, item: Planning) {
  if (!item.opinion) return
  const { id, input } = item.opinion
  const review = state.runs.find((r) => r.id === id && r.project === item.run.project)
  if (!review) throw Error('This review is unavailable.')
  checkOpinion(state, review, input)
  return review
}

export function checkPlanning(state: Records, source: Source, item: Planning) {
  const p = item.setup ?? connected(state, item.run.project)
  if (context(state, source, p, item.kind) !== item.context)
    throw Error('The project or agent changed. Reopen the task.')
  if (item.opinion) {
    subject(state, item)
    if (item.run.target?.machine === 'routine' && state.claudeProbe?.status !== 'passed')
      throw Error('Reviewer connection changed.')
  }
  return p
}

export async function freshInspection(state: Records, source: Source, item: Planning) {
  const p = checkPlanning(state, source, item)
  const review = subject(state, item)
  if ((review ? await remoteHead(source, p, review, true) : await source.head(p)) !== item.run.base)
    throw Error('The project changed. Ask again for a fresh reply.')
}

export async function beginInspection(
  state: Records,
  source: Source,
  kind: Planning['kind'],
  id: string,
  body: unknown,
) {
  let request: InspectionRequest
  let setup: Project | undefined
  let target: Target | undefined
  let opinion: Planning['opinion']
  let base: string | undefined
  if (kind === 'test' || kind === 'discover') {
    const input = kind === 'test' ? testRequest.parse(body) : findFilesRequest.parse(body)
    base = input.base
    const scan = await source.inspect(input.path, 'entry' in input ? input.entry : undefined)
    if ('profile' in input) {
      setup = configure(scan, crypto.randomUUID(), input.profile, base)
      keepRegressions(
        setup,
        state.projects.find((p) => p.path === setup!.path && !p.disconnected),
        input.keep,
      )
      request = { kind: 'test' }
    } else {
      setup = configure(scan, crypto.randomUUID(), scan.profile, base)
      request = { kind: 'discover', input }
    }
    id = setup.id
  } else if (kind === 'opinion') {
    const input = opinionRequest.parse(body)
    const review = state.runs.find((r) => r.id === id)
    if (!review) throw Error('This review is unavailable.')
    checkOpinion(state, review, input)
    target = reviewerTarget(state, input.agent)
    if (!target) throw Error('Connect ' + input.agent + ' in Agents to request a second opinion.')
    opinion = { input, id }
    request = { kind, ...opinion }
    base = review.base
    id = review.project
  } else if (kind === 'context') {
    request = { kind, input: contextRequest.parse(body) }
  } else {
    const parsed = kind === 'refine' ? refineRequest.parse(body) : undefined
    const input = parsed ?? previewRequest.parse(body)
    const p = connected(state, id)
    if (
      input.version !== (p.version ?? p.id) ||
      input.agent !== (state.target?.agent ?? 'Cloud agent')
    )
      throw Error('The project or agent changed. Reopen the task.')
    if (parsed) {
      request = { kind: 'refine', input: parsed, preferences: preferencesFor(state, id) }
      target = state.target
    } else {
      previewable(p)
      request = { kind: 'preview' }
    }
  }
  const p = setup ?? connected(state, id)
  const key = context(state, source, p, kind)
  if (request.kind === 'context' && request.input.version !== (p.version ?? p.id))
    throw Error('Project settings changed. Reopen the task.')
  if (target && target.machine !== 'routine') machineFor(state, target)
  if (
    state.planning?.some(
      (item) =>
        item.run.project === id &&
        item.kind === kind &&
        (!item.answer || (item.opinion && item.opinion.id === opinion?.id)) &&
        item.run.status !== 'failed',
    )
  )
    throw Error('A request is already in progress on this project.')
  base ??= await source.head(p)
  const input = request.kind === 'refine' ? request.input : undefined
  if (input?.contextBase && input.contextBase !== base)
    throw Error('Project changed. Refresh the project context.')
  if (input?.screenshot) previewFor(state, source, input.screenshot, p, base)

  const run: Run = {
    project: id,
    id: crypto.randomUUID(),
    base,
    branch: p.github!.branch,
    provider: target?.agent ?? 'Cloud agent',
    target,
    profileVersion: p.version ?? p.id,
    native: kind === 'refine' && hostedCapabilities(state, source).planning === 'checkout',
    discovering: true,
    revision: 1,
    time: Date.now(),
    status: 'queued',
    goal: 'Project inspection',
    criteria: '',
    timeout: inspectionMinutes(state.timeout),
  }
  const item: Planning = {
    run,
    request,
    kind,
    setup,
    opinion,
    context: key,
    screenshot: input?.screenshot,
    chat: !!input?.message,
    interview: input?.interview,
    expires: Date.now() + ((run.timeout ?? 5) + 6) * 60000,
  }
  if (opinion) await freshInspection(state, source, item)
  state.planning ??= []
  state.planning.push(item)
  return item
}

export const previewKey = (id: string) => 'handoffs/previews/' + id
export const originalKey = (id: string) => 'handoffs/original/' + id
export function previewFor(state: Records, source: Source, id: string, p: Project, base?: string) {
  const item = state.planning?.find(
    (i) => i.kind === 'preview' && i.screenshot === id && i.run.project === p.id,
  )
  if (
    !item ||
    !item.answer ||
    item.expires <= Date.now() ||
    (base && base !== item.run.base) ||
    context(state, source, p, 'preview') !== item.context
  )
    throw Error(
      'Screenshot preview expired or the project or agent changed. Preview the app again.',
    )
  return item
}

const contextPlan = z.strictObject({
  base: z.string(),
  entry: pathRule,
  scanned: z.int().nonnegative(),
  files: z.array(
    z.strictObject({
      path: pathRule,
      access: z.enum(['edit', 'read', 'guide']),
      reason: z.string().max(512),
      line: z.int().nonnegative().optional(),
      test: z.boolean().optional(),
    }),
  ),
  check: z.array(z.string()).optional(),
  runtime: z
    .strictObject({
      matched: z.array(z.string()),
      added: z.array(pathRule),
      omitted: z.array(pathRule),
    })
    .optional(),
})

export function finishInspection(item: Planning, value: unknown) {
  const base = item.run.base
  item.expires = Date.now() + 5 * 60000
  switch (item.kind) {
    case 'refine': {
      const { base: _, ...reply } = z.looseObject({ base: z.literal(base) }).parse(value)
      item.answer = planningAnswer(JSON.stringify(reply), !!item.chat, !!item.interview)
      break
    }
    case 'opinion': {
      const answer = opinionVerdict.extend(opinionRequest.shape).parse(value)
      if (
        !item.opinion ||
        answer.candidate !== item.opinion.input.candidate ||
        answer.screenshots !== item.opinion.input.screenshots ||
        answer.agent !== item.opinion.input.agent
      )
        throw Error('This review has changed. Reopen Checks.')
      item.answer = opinionVerdict.strip().parse(answer)
      break
    }
    case 'preview': {
      const { image } = z
        .strictObject({
          base: z.literal(base),
          image: z.string().max(12000000).startsWith('iVBORw0KGgo'),
        })
        .parse(value)
      item.screenshot = crypto.randomUUID()
      item.expires = Date.now() + 15 * 60000
      item.answer = { id: item.screenshot }
      return image
    }
    case 'test':
      item.answer = z
        .strictObject({ base: z.literal(base), checks: z.array(z.string().max(4000)).max(500) })
        .parse(value)
      break
    default:
      item.answer = contextPlan.extend({ base: z.literal(base) }).parse(value)
  }
}
