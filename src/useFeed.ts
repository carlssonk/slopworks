import { useEffect, useRef, useState } from 'react'
import type { State } from './model'

type Feed =
  | { status: 'loading' | 'pairing' | 'required' | 'expired'; state?: never }
  | { status: 'offline' | 'disconnected'; state?: State }
  | { status: 'ready'; state: State }

export function useFeed() {
  const [{ state, status }, setFeed] = useState<Feed>({ status: 'loading' })
  const version = useRef(0)
  const tag = useRef<string | null>(null)
  const pending = useRef(0)

  async function refresh() {
    const id = ++version.current
    pending.current++
    try {
      const response = await fetch('./api/state', {
        headers: tag.current ? { 'If-None-Match': tag.current } : {},
        signal: AbortSignal.timeout(20000),
        redirect: 'manual',
      })
      if (id !== version.current) return
      const login = response.headers.get('X-Slopworks-Access')
      if (
        login === 'required' ||
        (location.pathname.startsWith('/mac/') &&
          (response.type === 'opaqueredirect' || [401, 403].includes(response.status)))
      ) {
        tag.current = null
        return setFeed({ status: login === 'required' ? 'required' : 'expired' })
      }
      if (login === 'offline') return setFeed((f) => ({ status: 'offline', state: f.state }))
      if (response.status === 401 && response.headers.has('X-Slopworks-Pair')) {
        tag.current = null
        return setFeed({ status: 'pairing' })
      }
      if (response.status === 304) {
        setFeed((f) => (f.state && f.status !== 'ready' ? { status: 'ready', state: f.state } : f))
        return
      }
      if (!response.ok) throw Error('Unable to load reviews.')
      const state = (await response.json()) as State
      if (id !== version.current) return
      tag.current = response.headers.get('etag')
      setFeed({ status: 'ready', state })
    } catch (error) {
      if (id === version.current) setFeed((f) => ({ status: 'disconnected', state: f.state }))
      throw error
    } finally {
      pending.current--
    }
  }

  const signedOut = status === 'pairing' || status === 'required' || status === 'expired'
  useEffect(() => {
    if (signedOut) return
    // A slow mobile connection must get to finish one poll before another
    // starts. Explicit refreshes after a user action still take priority.
    const poll = () => {
      if (!pending.current && !document.hidden) void refresh().catch(() => {})
    }
    poll()
    const interval = setInterval(poll, 2300)
    const controller = new AbortController()
    const { signal } = controller
    document.addEventListener('visibilitychange', poll, { signal })
    window.addEventListener('online', poll, { signal })
    window.addEventListener('pageshow', poll, { signal })
    return () => {
      clearInterval(interval)
      controller.abort()
    }
  }, [signedOut])
  return { state, refresh, status }
}
