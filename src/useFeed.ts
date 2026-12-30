import { useEffect, useRef, useState } from 'react'
import type { State } from './model'

export function useFeed(setError: (message: string) => void) {
  const [state, setState] = useState<State>()
  const version = useRef(0)
  const tag = useRef<string | null>(null)
  async function refresh() {
    const id = ++version.current
    const response = await fetch('/api/state', {
      headers: tag.current ? { 'If-None-Match': tag.current } : {},
    })
    if (response.status === 304) return
    if (!response.ok) throw new Error('Unable to load reviews.')
    const value = await response.json()
    if (id === version.current) {
      tag.current = response.headers.get('etag')
      setState(value)
    }
  }
  useEffect(() => {
    const poll = () =>
      refresh().catch(() =>
        setError('Cannot reach Slopworks. Check your connection or refresh to sign in.'),
      )
    const visiblePoll = () => {
      if (!document.hidden) void poll()
    }
    poll()
    const interval = setInterval(visiblePoll, 2300)
    document.addEventListener('visibilitychange', visiblePoll)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', visiblePoll)
    }
  }, [])
  return { state, refresh }
}
