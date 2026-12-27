export async function request(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { signal },
  )
  if (!response.ok) throw new Error((await response.json()).error ?? 'Request failed.')
  return response.json()
}
