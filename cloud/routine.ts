import { z } from 'zod'
import type { ClaudeTest } from '../src/model.ts'

export type RoutineConfig = { CLAUDE_ROUTINE_ID?: string; CLAUDE_ROUTINE_TOKEN?: string }
const endpoint = 'https://api.anthropic.com/v1/claude_code/routines/'
const trigger = /^trig_[a-zA-Z0-9_-]{1,128}$/
export const connectionRequest = z.strictObject({
  id: z
    .string()
    .trim()
    .max(220)
    .transform((s) =>
      s.startsWith(endpoint) && s.endsWith('/fire') ? s.slice(endpoint.length, -5) : s,
    )
    .pipe(z.string().regex(trigger)),
  token: z
    .string()
    .trim()
    .min(16)
    .max(2048)
    .regex(/^[!-~]+$/),
})
export type StoredTrigger = { id: string; nonce: string; ciphertext: string }
export type Probe = ClaudeTest & { native?: boolean; digest?: string; pending?: StoredTrigger }
const encode = new TextEncoder()
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const base64 = (data: Uint8Array) => btoa(String.fromCharCode(...data))

async function key(secret?: string) {
  if (!secret || !/^[a-f0-9]{64}$/.test(secret))
    throw new Error('Configure the SLOPWORKS_CONNECTION_KEY Worker secret first.')
  return crypto.subtle.importKey(
    'raw',
    Uint8Array.from(secret.match(/../g)!, (part) => parseInt(part, 16)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )
}
function options(id: string, nonce: string) {
  return {
    name: 'AES-GCM',
    iv: bytes(nonce),
    additionalData: encode.encode('slopworks/claude/' + id),
  }
}
export async function sealTrigger(input: unknown, secret?: string): Promise<StoredTrigger> {
  const parsed = connectionRequest.safeParse(input)
  if (!parsed.success)
    throw new Error('Enter the Fire URL and trigger token from the Claude scheduled task.')
  const { id, token } = parsed.data
  const nonce = base64(crypto.getRandomValues(new Uint8Array(12)))
  const encrypted = await crypto.subtle.encrypt(
    options(id, nonce),
    await key(secret),
    encode.encode(token),
  )
  return { id, nonce, ciphertext: base64(new Uint8Array(encrypted)) }
}
export async function savedRoutine(saved: StoredTrigger, secret?: string) {
  try {
    const token = await crypto.subtle.decrypt(
      options(saved.id, saved.nonce),
      await key(secret),
      bytes(saved.ciphertext),
    )
    const fire = routine({
      CLAUDE_ROUTINE_ID: saved.id,
      CLAUDE_ROUTINE_TOKEN: new TextDecoder().decode(token),
    })
    if (fire) return fire
  } catch {
    /* Never expose the encrypted credential or key. */
  }
  throw new Error('Cannot open the Claude connection. Check the Worker key or reconnect in Agents.')
}

// A trigger starts exactly one task. Never repeat a fire request after a timeout.
export function routine({ CLAUDE_ROUTINE_ID: id, CLAUDE_ROUTINE_TOKEN: token }: RoutineConfig) {
  if (!id || !token || !trigger.test(id)) return
  return async (job: string, secret: string) => {
    const result = await fetch(endpoint + id + '/fire', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + token,
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: JSON.stringify({ id: job, secret }) }),
    }).catch(() => {
      throw new Error(
        'Claude did not confirm the launch. Check Scheduled in Claude before retrying.',
      )
    })
    if (!result.ok) {
      if (result.status === 429)
        throw new Error('Claude task rate limit reached. Check usage and retry later.')
      if ([401, 403, 404].includes(result.status))
        throw new Error(
          'Claude rejected the trigger. Check the Fire URL, token and account permissions.',
        )
      throw new Error(
        'Claude launch failed (' + result.status + '). Check the scheduled task and usage limits.',
      )
    }
    // A successful fire may already be running. Link metadata is optional and
    // must never invalidate its single-use callback or cause a second fire.
    const data = (await result.json().catch(() => null)) as {
      claude_code_session_id?: unknown
      claude_code_session_url?: unknown
    } | null
    const url = data?.claude_code_session_url
    const idFromLink =
      typeof url === 'string'
        ? /^https:\/\/claude\.ai\/code\/([A-Za-z0-9_-]{1,180})\/?(?:[?#].*)?$/.exec(url)?.[1]
        : undefined
    if (idFromLink) return idFromLink
    const session = data?.claude_code_session_id
    if (typeof session === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(session)) return session
    return undefined
  }
}
