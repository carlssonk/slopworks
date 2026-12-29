import { confirmed } from '../src/memory.ts'
import { atReviewLimit, canSubmit, type Run } from '../src/model.ts'
import { connected } from '../server/projects.ts'
import { decode, planningAnswer, planningPrompt, refineRequest } from '../server/planning.ts'
import { credential, reserved } from './autonomy.ts'
import type { Records } from './database.ts'
import type { Source } from './github.ts'
import { machineFor } from './personal.ts'

// A transient inspection uses the same checkout and verification.json channel as
// discovery. It never becomes a task, an idea, a review or a publishable ref.
export type Planning = {
  run: Run
  context: string
  chat: boolean
  interview: boolean
  prompt?: string
  answer?: ReturnType<typeof planningAnswer>
  expires: number
}

export function canInspect(state: Records) {
  const target = state.target
  if (!target || target.agent === 'Codex Cloud') return false
  if (target.machine === 'routine')
    return (
      target.agent === 'Claude Code Cloud' &&
      state.claudeProbe?.status === 'passed' &&
      !!state.claudeProbe.inspect &&
      !!state.claudeProbe.native
    )
  const agent = target.agent
  return (
    agent !== 'Claude Code Cloud' &&
    state.machines.some(
      (m) => m.id === target.machine && m.native && m.inspect && m.agents.includes(agent),
    )
  )
}

function context(state: Records, source: Source, project: string) {
  const p = connected(state, project)
  if (
    !p.github ||
    p.linked?.length ||
    !canInspect(state) ||
    reserved(state, project) ||
    !canSubmit(state, p) ||
    atReviewLimit(state, project)
  )
    throw Error('Project or agent unavailable. Reopen the task.')
  return JSON.stringify([
    p.version ?? p.id,
    p.github.branch,
    credential(state, source),
    state.memory?.[project]?.version,
    state.preferences?.[project]?.version,
  ])
}

export function checkPlanning(state: Records, source: Source, item: Planning) {
  if (context(state, source, item.run.project) !== item.context)
    throw Error('The project or agent changed. Reopen the task.')
}

export async function beginPlanning(
  state: Records,
  source: Source,
  project: string,
  body: unknown,
) {
  const input = refineRequest.parse(body)
  const p = connected(state, project)
  const target = state.target
  const key = context(state, source, project)
  if (!target || target.agent !== input.agent || input.version !== (p.version ?? p.id))
    throw Error('The project or agent changed. Reopen the task.')
  if (input.screenshot) throw Error('Local screenshots cannot be used for hosted chat.')
  if (target.machine !== 'routine') machineFor(state, target)
  if (
    state.planning?.some(
      (item) => item.run.project === project && !item.answer && item.run.status !== 'failed',
    )
  )
    throw Error('A planning request is already in progress on this project.')
  const base = await source.head(p)
  if (input.contextBase && input.contextBase !== base)
    throw Error('Project changed. Refresh the project context.')
  const preferences = [
    ...(state.preferences?.[project]?.rules.map((r) => r.text) ?? []),
    ...confirmed(state, project),
  ]
  const history = [...(input.history ?? [])]
  let prompt: string
  do {
    prompt =
      planningPrompt(p, { ...input, history }, preferences, p.guidance ?? []) +
      '\n' +
      'This is a planning request. Do not implement anything. Return only {"edits":[{"path":"verification.json","content":"..."}]}. Encode a JSON array containing exactly one response object in content. The virtual file is the answer, never a project edit.'
    if (prompt.length <= 200000) break
    if (!history.length)
      throw Error('The planning request is too long. Shorten the message or evidence.')
    history.shift()
  } while (true)
  const run: Run = {
    project,
    id: crypto.randomUUID(),
    base,
    branch: p.github!.branch,
    provider: target.agent,
    target,
    profileVersion: input.version,
    native: true,
    discovering: true,
    revision: 1,
    time: Date.now(),
    status: 'queued',
    goal: 'Planning conversation',
    criteria: '',
    timeout: Math.min(10, state.timeout),
  }
  const item: Planning = {
    run,
    context: key,
    prompt,
    chat: !!input.message,
    interview: input.interview,
    expires: Date.now() + ((run.timeout ?? 5) + 6) * 60000,
  }
  state.planning ??= []
  state.planning.push(item)
  return item
}

export function finishPlanning(item: Planning, raw: string) {
  try {
    const value = decode(raw)
    const result = Array.isArray(value) && value.length === 1 ? value[0] : value
    item.answer = planningAnswer(JSON.stringify(result), item.chat, item.interview)
  } catch {
    item.run.status = 'failed'
    item.run.error = 'Could not read the planning reply. Your draft is unchanged. Try again.'
  }
  item.expires = Date.now() + 5 * 60000
}
