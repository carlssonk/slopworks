export async function request(path: string, body?: object, signal?: AbortSignal) {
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
    const data = await response.json().catch(() => null)
    throw Error(data?.error ?? 'Request failed. Check your connection to Slopworks.')
  }
  return response.json()
}

// Local inspections finish with the request. The hosted adapter owns a private
// ticket until completion or cancellation, including when a browser tab closes.
export async function inspectRequest(
  path: string,
  input: object,
  signal: AbortSignal,
  hosted: boolean,
) {
  if (!hosted) return request(path, input, signal)
  const { ticket } = await request(path, input)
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
      const reply = await request(session, {}, signal)
      if (!reply.ticket) return reply
    }
  } catch (e) {
    if (!signal.aborted) stop()
    throw e
  } finally {
    window.removeEventListener('pagehide', leave)
    signal.removeEventListener('abort', stop)
  }
}
