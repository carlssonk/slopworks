import { useEffect, useRef, useState } from 'react'
import type { State } from './model'

export function useFeed() {
  const [state, setState] = useState<State>()
  const [pairing, setPairing] = useState(false)
  const [offline, setOffline] = useState(false)
  const [access, setAccess] = useState<'required' | 'offline' | 'expired'>()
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
        setState(undefined)
        setAccess(login === 'required' ? 'required' : 'expired')
        return
      }
      if (login === 'offline') {
        setAccess('offline')
        setOffline(true)
        return
      }
      if (response.status === 401 && response.headers.has('X-Slopworks-Pair')) {
        setState(undefined)
        setPairing(true)
        return
      }
      if (response.status !== 304) {
        if (!response.ok) throw Error('Unable to load reviews.')
        const value = await response.json()
        if (id !== version.current) return
        tag.current = response.headers.get('etag')
        setState(value)
      }
      setAccess(undefined)
      setOffline(false)
    } catch (error) {
      if (id === version.current) setOffline(true)
      throw error
    } finally {
      pending.current--
    }
  }

  const signedOut = access === 'expired' || access === 'required'
  useEffect(() => {
    if (pairing || signedOut) return
    // A slow mobile connection must get to finish one poll before another
    // starts. Explicit refreshes after a user action still take priority.
    const poll = () => {
      if (!pending.current && !document.hidden) void refresh().catch(() => {})
    }
    poll()
    const interval = setInterval(poll, 2300)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', poll)
    window.addEventListener('pageshow', poll)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', poll)
      window.removeEventListener('pageshow', poll)
    }
  }, [pairing, signedOut])
  return { state, refresh, pairing, offline, access }
}
