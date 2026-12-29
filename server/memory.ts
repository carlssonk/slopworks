import { z } from 'zod'
import type { State, Run } from '../src/model.ts'
import { directionKey } from '../src/model.ts'
import { confirmed, suggestions, type MemoryBook } from '../src/memory.ts'
import { connected } from './projects.ts'

const rule = {
  text: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[^\p{Cc}]+$/u),
  kind: z.enum(['Guidance', 'Good example', 'Avoid']),
}
const source = z.string().max(110)
const version = z.number().int().nonnegative()
const mutation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), version, ...rule, source: source.optional() }),
  z.strictObject({ action: z.literal('edit'), version, ...rule, id: z.uuid() }),
  z.strictObject({ action: z.literal('remove'), version, id: z.uuid() }),
  z.strictObject({ action: z.literal('dismiss'), version, source }),
])
export function updateMemory(state: State, project: string, body: unknown) {
  connected(state, project)
  const data = mutation.parse(body)
  const book: MemoryBook = structuredClone(
    state.memory?.[project] ?? { version: 0, rules: [], dismissed: [] },
  )
  if (book.version !== data.version) throw Error('Project memory changed. Refresh and retry.')
  const origin = 'source' in data ? data.source : undefined
  const group = origin
    ? suggestions(state, project).find((s) => s.sources.includes(origin))
    : undefined
  if (origin && !group) throw Error('That example is no longer available.')
  if (
    'text' in data &&
    book.rules.some(
      (r) =>
        r.kind === data.kind &&
        directionKey(r.text) === directionKey(data.text) &&
        (data.action === 'add' || r.id !== data.id),
    )
  )
    throw Error('Already remembered on this project.')
  if (data.action === 'add') {
    if (book.rules.length >= 24)
      throw Error('Remove an entry before adding another. The limit is 24.')
    book.rules.unshift({
      id: crypto.randomUUID(),
      kind: data.kind,
      text: data.text,
      sources: group?.sources ?? [],
    })
  } else if (data.action === 'dismiss') book.dismissed.push(...group!.sources)
  else {
    const rule = book.rules.find((r) => r.id === data.id)
    if (!rule) throw Error('Unknown memory entry.')
    if (data.action === 'edit') Object.assign(rule, { kind: data.kind, text: data.text })
    else book.rules = book.rules.filter((r) => r !== rule)
  }
  book.version++
  ;(state.memory ??= {})[project] = book
}
export function pinMemory(state: State, run: Run, prior?: Run) {
  if (run.provider === 'Sample') return
  const pinned = prior ? prior.memory : confirmed(state, run.project)
  if (pinned?.length) run.memory = [...pinned]
}
export function memoryInstructions(run: Run) {
  return run.memory?.length
    ? 'Owner-confirmed project guidance and examples. Current instructions, checks and access limits take priority. ' +
        JSON.stringify(run.memory)
    : ''
}
export function followup(state: State, id: string, body: unknown) {
  const input = z
    .strictObject({
      status: z.enum(['kept', 'regression', 'reverted']),
      note: z.string().trim().max(500),
    })
    .parse(body)
  const run = state.runs.find((r) => r.id === id && r.status === 'approved')
  if (!run) throw Error('Choose an approved change.')
  run.followup = { ...input, time: Date.now() }
}
