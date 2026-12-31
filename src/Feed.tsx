import { useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import { ChevronUp, ChevronDown } from 'lucide-react'

// Leave keyboard scrolling inside evidence panels and controls to the browser.
export function Feed({ children }: { children: ReactNode[] }) {
  const stream = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const count = children.length
  const move = useCallback(
    (step: number) => {
      const next = stream.current?.children[index + step] as HTMLElement | undefined
      if (!next) return
      next.focus({ preventScroll: true })
      next.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    },
    [index],
  )
  useEffect(() => {
    if (count < 2) return
    const root = stream.current!
    function update() {
      const middle = innerHeight / 2
      const first = Array.from(root.children).findIndex(
        (child) => child.getBoundingClientRect().bottom > middle,
      )
      setIndex(first === -1 ? count - 1 : first)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [count])
  useEffect(() => {
    if (count < 2) return
    function navigate(e: KeyboardEvent) {
      if (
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
      <div ref={stream} className="stream">
        {children}
      </div>
      {count > 1 && (
        <div className="post-navigation">
          <button aria-label="Previous review" disabled={index === 0} onClick={() => move(-1)}>
            <ChevronUp />
          </button>
          <button aria-label="Next review" disabled={index >= count - 1} onClick={() => move(1)}>
            <ChevronDown />
          </button>
        </div>
      )}
    </>
  )
}
