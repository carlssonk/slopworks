import { errorMessage } from './errors'
import { useState } from 'react'

type Action =
  { status: 'idle' } | { status: 'busy'; label: string } | { status: 'failed'; message: string }

export function useAction() {
  const [action, set] = useState<Action>({ status: 'idle' })
  const busy = action.status === 'busy'
  function setError(message: string) {
    set((current) =>
      current.status === 'busy'
        ? current
        : message
          ? { status: 'failed', message }
          : { status: 'idle' },
    )
  }
  async function perform(work: () => Promise<void>, label = 'Working') {
    if (busy) return false
    set({ status: 'busy', label })
    try {
      await work()
      set({ status: 'idle' })
      return true
    } catch (error) {
      set({ status: 'failed', message: errorMessage(error) })
      return false
    }
  }
  return {
    busy,
    label: busy ? action.label : '',
    error: action.status === 'failed' ? action.message : '',
    setError,
    perform,
  }
}

export async function request<T = unknown>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    './api/' + path,
    body
      ? {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { signal, redirect: 'error' },
  )
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null
    throw Error(data?.error ?? 'Request failed. Check your connection to Slopworks.')
  }
  return response.json() as Promise<T>
}

// Local inspections finish with the request. The hosted adapter owns a private
// ticket until completion or cancellation, including when a browser tab closes.
export async function inspectRequest(
  path: string,
  input: object,
  signal: AbortSignal,
  hosted: boolean,
) {
  type Result = { checks: string[] }
  if (!hosted) return request<Result>(path, input, signal)
  const { ticket } = await request<{ ticket: string }>(path, input)
  if (!ticket) throw Error('Could not start the inspection. Refresh the page and try again.')
  const session = 'inspections/' + ticket
  const stop = () => {
    void request(session, { cancel: true }).catch(() => {})
  }
  if (signal.aborted) {
    stop()
    signal.throwIfAborted()
  }
  const leave = () => {
    navigator.sendBeacon(
      './api/' + session,
      new Blob([JSON.stringify({ cancel: true })], { type: 'application/json' }),
    )
  }
  window.addEventListener('pagehide', leave)
  signal.addEventListener('abort', stop, { once: true })
  try {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      signal.throwIfAborted()
      const reply = await request<Result | { ticket: string }>(session, {}, signal)
      if (!('ticket' in reply)) return reply
    }
  } catch (e) {
    if (!signal.aborted) stop()
    throw e
  } finally {
    window.removeEventListener('pagehide', leave)
    signal.removeEventListener('abort', stop)
  }
}
