import { useEffect, useRef, type RefObject } from 'react'

// Accumulate visits in this tab.
// Only the duration leaves the page, on a decision. No interaction log.
export function useReviewTime(article: RefObject<HTMLElement | null>, id: string | undefined) {
  const duration = useRef(0)
  const update = useRef(() => {})
  const key = 'slopworks.review.' + id
  useEffect(() => {
    const node = article.current
    if (!node || !id) return
    duration.current = 0
    try {
      duration.current = Number(sessionStorage.getItem(key)) || 0
    } catch {
      /* Per-visit estimate when storage is disabled. */
    }
    let visible = false
    let last = performance.now()
    let activeUntil = last + 30000
    let counting = false
    function tick() {
      const now = performance.now()
      if (counting) duration.current += Math.max(0, Math.min(activeUntil, now) - last)
      counting = visible && !document.hidden && document.hasFocus()
      last = now
    }
    function interact() {
      tick()
      activeUntil = last + 30000
    }
    update.current = tick
    // A tall comparison can span several phone screens. Use half the
    // smaller of the card and the viewport, recalculating after expansion.
    let observer: IntersectionObserver | undefined
    const watch = () => {
      observer?.disconnect()
      const threshold = Math.min(0.5, (innerHeight * 0.5) / Math.max(1, node.offsetHeight))
      observer = new IntersectionObserver(
        ([entry]) => {
          visible = entry.isIntersecting && entry.intersectionRatio >= threshold
          tick()
        },
        { threshold },
      )
      observer.observe(node)
    }
    const size = new ResizeObserver(watch)
    size.observe(node)
    window.addEventListener('resize', watch)
    function save() {
      tick()
      try {
        sessionStorage.setItem(key, String(duration.current))
      } catch {
        /* Storage is optional. */
      }
    }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    window.addEventListener('blur', tick)
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart']
    for (const name of events) node.addEventListener(name, interact, { passive: true })
    return () => {
      save()
      window.removeEventListener('pagehide', save)
      update.current = () => {}
      observer?.disconnect()
      size.disconnect()
      window.removeEventListener('resize', watch)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
      window.removeEventListener('blur', tick)
      for (const name of events) node.removeEventListener(name, interact)
    }
  }, [article, id, key])
  return {
    read: () => {
      update.current()
      return duration.current > 0 ? Math.max(1, Math.round(duration.current)) : undefined
    },
    reset: () => {
      duration.current = 0
      try {
        sessionStorage.removeItem(key)
      } catch {
        /* Storage is optional. */
      }
    },
  }
}
