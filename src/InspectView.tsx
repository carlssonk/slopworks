import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// Both revisions share a scroll container and a single transform origin.
export function InspectView({
  children,
  actions,
  zoomable,
  slider,
}: {
  children: ReactNode
  actions: ReactNode
  zoomable: boolean
  slider: ReactNode
}) {
  const view = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  function rememberPoint(el: HTMLDivElement, x: number, y: number) {
    anchor.current = {
      x,
      y,
      left: (el.scrollLeft + x) / el.scrollWidth,
      top: (el.scrollTop + y) / el.scrollHeight,
    }
  }
  useLayoutEffect(() => {
    const el = view.current!
    const point = anchor.current
    if (point)
      el.scrollTo(point.left * el.scrollWidth - point.x, point.top * el.scrollHeight - point.y)
  }, [zoom])
  useEffect(() => {
    if (!zoomable) return
    const el = view.current!
    let initial = 0
    function pinch(event: TouchEvent) {
      if (event.touches.length !== 2) {
        initial = 0
        return
      }
      event.preventDefault()
      const [a, b] = Array.from(event.touches)
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      if (!initial) {
        const bounds = el.getBoundingClientRect()
        rememberPoint(
          el,
          (a.clientX + b.clientX) / 2 - bounds.left,
          (a.clientY + b.clientY) / 2 - bounds.top,
        )
        initial = (distance * el.clientWidth) / el.scrollWidth
      } else setZoom(Math.max(1, Math.min(4, distance / initial)))
    }
    const events = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const
    for (const name of events) el.addEventListener(name, pinch, { passive: false })
    return () => {
      for (const name of events) el.removeEventListener(name, pinch)
    }
  }, [zoomable])
  return (
    <>
      <div
        ref={view}
        className="inspect-view"
        tabIndex={0}
        aria-label="Comparison preview"
        data-zoomed={zoom > 1 || undefined}
        style={{ '--zoom': zoom } as React.CSSProperties}
      >
        {children}
      </div>
      <div className="inspect-tools">
        {zoom > 1 && slider}
        {zoomable && (
          <button
            className="plain"
            aria-pressed={zoom > 1}
            onClick={() => {
              const el = view.current!
              rememberPoint(el, el.clientWidth / 2, el.clientHeight / 2)
              setZoom(zoom === 1 ? 2 : 1)
            }}
          >
            {zoom === 1 ? 'Zoom 2×' : 'Reset zoom'}
          </button>
        )}
        {actions}
      </div>
    </>
  )
}
