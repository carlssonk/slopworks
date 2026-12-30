import { z } from 'zod'
import type { Records } from './database.ts'
import { online, type Target } from '../src/model.ts'

// Claude's network proxy manages Cloudflare Access separately. This header
// carries only the short-lived credential for one Claude task.
export const taskHeader = 'X-Slopworks-Task'
export const taskCallback = /^\/jobs\/personal\/(claim|complete|failed|workspace)$/
const agent = z.enum(['Codex', 'Claude Code', 'Codex Cloud'])
export const target = z.union([
  z.strictObject({ machine: z.uuid(), agent }),
  z.strictObject({ machine: z.literal('routine'), agent: z.literal('Claude Code Cloud') }),
])
export const presence = z.strictObject({
  native: z.boolean().optional(),
  name: z.string().trim().min(1).max(64),
  agents: z.array(agent).max(3),
  slots: z.number().int().min(1).max(3),
})
export function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}
export async function digest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}
export function machineFor(state: Records, target: Target) {
  const m = state.machines.find((m) => m.id === target.machine)
  if (target.agent === 'Claude Code Cloud' || !m || !online(m) || !m.agents.includes(target.agent))
    throw new Error('Runner offline or login unavailable. Check Agents.')
  if (m.paused) throw new Error('Runner paused. Resume it in Agents first.')
  return m
}
export function checkedEdits(value: unknown, editable: string[]) {
  // Keep the edit validator strict for source files. Empty metadata is
  // forwarded as an invalid optional check so the verifier can report it.
  if (
    editable.includes('@verification') &&
    value &&
    typeof value === 'object' &&
    '@verification' in value &&
    typeof value['@verification'] === 'string' &&
    !value['@verification'].trim()
  )
    value = { ...value, '@verification': 'null' }
  const edits = z
    .partialRecord(
      z.enum(editable),
      z
        .string()
        .max(200000)
        .refine((v) => !!v.trim()),
    )
    .parse(value)
  if (!Object.keys(edits).length || Object.keys(edits).some((file) => !editable.includes(file)))
    throw new Error('Builder returned unauthorized files.')
  return edits
}

export function taskScope(stage: import('./protocol.ts').Job['stage'], editable: string[]) {
  if (
    stage === 'investigate' ||
    stage === 'discover' ||
    stage === 'criteria' ||
    stage === 'plan' ||
    stage === 'challenge'
  )
    return ['verification.json']
  return editable
}
