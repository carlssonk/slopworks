import { useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import { ChevronUp, ChevronDown } from 'lucide-react'

function reveal(card: Element) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  // Snap immediately, then animate the visible displacement for a fixed duration.
  const before = !reduced ? card.getBoundingClientRect().top : undefined
  card.scrollIntoView({
    block: card.closest('.inbox') ? 'center' : 'start',
    behavior: 'instant',
  })
  if (before !== undefined) {
    const delta = before - card.getBoundingClientRect().top
    // Keep snap targets stationary so the browser doesn't counter-scroll.
    const previous = delta > 0 ? card.previousElementSibling : card.nextElementSibling
    for (const item of [previous, card]) {
      item
        ?.querySelector('.post')
        ?.animate([{ translate: '0 ' + delta + 'px' }, { translate: '0 0' }], {
          duration: 200,
          easing: 'ease-out',
        })
    }
  }
}

// Read the current position directly so a second input need not wait for
// the scroll event and React render from the previous navigation.
function visibleIndex(root: HTMLElement) {
  const box = root.closest('.inbox')?.getBoundingClientRect()
  const middle = box ? box.top + box.height / 2 : innerHeight / 2
  const first = Array.from(root.children).findIndex(
    (child) => child.getBoundingClientRect().bottom > middle,
  )
  return first === -1 ? root.childElementCount - 1 : first
}

// Group trackpad momentum into one gesture. Native snapping handles touch and
// scrollbar movement, but a short wheel step can otherwise snap back in place.
function pageWithWheel(pane: HTMLElement, root: HTMLElement) {
  let last = -Infinity
  let lastDirection = 0
  function wheel(e: WheelEvent) {
    if (e.ctrlKey || e.shiftKey || e.defaultPrevented || Math.abs(e.deltaY) <= Math.abs(e.deltaX))
      return
    if (
      e.target instanceof Element &&
      e.target.closest('dialog, select, textarea, .evidence, .code-comparison, .pilot-bars, .card')
    )
      return
    const direction = Math.sign(e.deltaY)
    // Line and page events represent discrete steps. Only group pixel momentum.
    const momentum =
      e.deltaMode === WheelEvent.DOM_DELTA_PIXEL &&
      direction === lastDirection &&
      e.timeStamp - last <= 160
    last = e.timeStamp
    if (momentum) {
      e.preventDefault()
      return
    }
    const next = root.children[visibleIndex(root) + direction]
    if (!next) return
    e.preventDefault()
    lastDirection = direction
    reveal(next)
  }
  pane.addEventListener('wheel', wheel, { passive: false })
  return () => pane.removeEventListener('wheel', wheel)
}

// Leave keyboard scrolling inside evidence panels and controls to the browser.
export function Feed({ children }: { children: ReactNode[] }) {
  const stream = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const count = children.length
  const move = useCallback((step: number) => {
    const root = stream.current
    if (!root) return
    const next = root.children[visibleIndex(root) + step] as HTMLElement | undefined
    if (!next) return
    next.focus({ preventScroll: true })
    reveal(next)
  }, [])
  useEffect(() => {
    if (count < 2) return
    const root = stream.current!
    const pane = root.closest<HTMLElement>('.inbox')
    const stopWheel = pane && pageWithWheel(pane, root)
    const scrollTarget = pane ?? window
    function update() {
      setIndex(visibleIndex(root))
    }
    update()
    scrollTarget.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      stopWheel?.()
      scrollTarget.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [count])
  useEffect(() => {
    if (count < 2) return
    function navigate(e: KeyboardEvent) {
      if (
        !stream.current?.getClientRects().length ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.defaultPrevented ||
        document.querySelector('dialog[open]')
      )
        return
      if (
        e.target instanceof Element &&
        e.target.closest(
          'input, textarea, select, video, [contenteditable], pre, .details, .diff-files',
        )
      )
        return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        move(e.key === 'ArrowDown' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [count, move])
  return (
    <>
      {count > 1 && (
        <div className="post-navigation" role="group" aria-label="Review navigation">
          <button
            aria-label="Previous review"
            title="Previous review"
            disabled={index === 0}
            onClick={() => move(-1)}
          >
            <ChevronUp />
          </button>
          <span>
            {index + 1} / {count}
          </span>
          <button
            aria-label="Next review"
            title="Next review"
            disabled={index >= count - 1}
            onClick={() => move(1)}
          >
            <ChevronDown />
          </button>
        </div>
      )}
      <div ref={stream} className="stream">
        {children}
      </div>
    </>
  )
}
