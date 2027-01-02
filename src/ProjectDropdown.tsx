import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronsUpDown, FolderGit2, Layers } from 'lucide-react'
import { ProjectIcon } from './shared'
import type { Project } from './model'

type Option = { id: string; label: string; count: number; project?: Project }

export function ProjectDropdown({
  options,
  selection,
  select,
  children,
}: {
  options: Option[]
  selection: string
  select: (id: string) => void
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const current = options.find((o) => o.id === selection)
  const label = current?.label ?? 'Select project'
  const icon = (o: Option) =>
    o.project ? (
      <ProjectIcon project={o.project} />
    ) : (
      <span className="project-icon all-projects">
        <Layers />
      </span>
    )
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (!open) return
    const panel = menu.current!
    const anchor = button.current!
    function position() {
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= innerHeight) {
        panel.hidePopover()
        return
      }
      const top = rect.bottom + 6
      panel.style.top = top + 'px'
      panel.style.left = Math.max(8, Math.min(rect.left, innerWidth - panel.offsetWidth - 8)) + 'px'
      panel.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px'
    }
    position()
    const selected =
      panel.querySelector<HTMLElement>('[aria-pressed=true]') ?? panel.querySelector('button')
    selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest' })
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

  return (
    <>
      <button
        className="scope-switch"
        ref={button}
        aria-label={'Switch project · ' + label}
        aria-expanded={open}
        aria-controls="project-dropdown"
        popoverTarget="project-dropdown"
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!menu.current?.matches(':popover-open')) event.currentTarget.click()
            else menu.current.querySelector('button')?.focus()
          }
        }}
      >
        {current ? icon(current) : <FolderGit2 size={18} />}
        <span>{label}</span>
        <ChevronsUpDown size={16} />
      </button>
      <div
        id="project-dropdown"
        className="project-menu scope-dropdown"
        role="group"
        aria-label="Switch project"
        ref={menu}
        popover="auto"
        onToggle={(event) => setOpen(event.currentTarget.matches(':popover-open'))}
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('button'))
            event.currentTarget.hidePopover()
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget &&
            !event.currentTarget.contains(event.relatedTarget) &&
            event.relatedTarget !== button.current
          )
            event.currentTarget.hidePopover()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.currentTarget.hidePopover()
            setOpen(false)
            button.current?.focus()
            return
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const options = Array.from(event.currentTarget.querySelectorAll('button'))
          const current = options.findIndex((button) => button === event.target)
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? options.length - 1
                : (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
          options[next]?.focus()
        }}
      >
        {options.map((o) => (
          <button
            key={o.id}
            aria-label={o.label}
            aria-pressed={o === current}
            onClick={() => select(o.id)}
          >
            {icon(o)}
            <strong>{o.label}</strong>
            <span>{o.count}</span>
            {o === current && <Check size={16} />}
          </button>
        ))}
        {children}
      </div>
    </>
  )
}
