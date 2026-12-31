import { useEffect, useRef, type ReactNode } from 'react'
import { X, Mountain, FolderGit2, Gamepad2, Terminal, PanelsTopLeft } from 'lucide-react'
import type { Project } from './model'
export const labels = {
  queued: 'Queued',
  publishQueued: 'Queued to publish',
  publishing: 'Publishing',
  building: 'Building',
  verifying: 'Verifying',
  review: 'Needs review',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Stopped',
  revised: 'Revised',
  answered: 'Replied',
  failed: 'Failed',
}
export function Brand() {
  return (
    <div className="brand">
      <svg
        viewBox="0 0 36 36"
        aria-hidden="true"
        fill="none"
        strokeWidth="4.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 22V6h16" stroke="#1ad7ce" />
        <path d="M15 30h16V14" stroke="#ff3059" />
        <path d="M8 24V9h15M13 27h15V12" stroke="currentColor" />
        <circle cx="18" cy="18" r="3" fill="currentColor" />
      </svg>
      Slopworks
    </div>
  )
}
export function ago(time: number) {
  const min = Math.floor((Date.now() - time) / 60000)
  if (min < 1) return 'Just now'
  if (min < 60) return min + 'm ago'
  if (min < 1440) return Math.floor(min / 60) + 'h ago'
  return new Date(time).toLocaleDateString()
}
export function Modal({
  title,
  children,
  close,
  large = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  large?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={large ? 'large' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialogbody">
        <div className="between">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function ProjectIcon({ project }: { project: Project }) {
  const kind = project.runner?.kind ?? (project.name === 'Fjord' ? 'fjord' : 'static')
  const Icon = {
    game: Gamepad2,
    cli: Terminal,
    browser: PanelsTopLeft,
    fjord: Mountain,
    static: FolderGit2,
  }[kind]
  return (
    <span className={'project-icon ' + kind}>
      <Icon />
    </span>
  )
}
