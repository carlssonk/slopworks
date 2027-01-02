import { useSyncExternalStore, useState, type ReactNode, type CSSProperties } from 'react'
import { Columns2, MessageCircle, PanelsTopLeft } from 'lucide-react'
import type { State, Run, Task, Region, Moment } from './model'
import { TaskThread } from './Tasks'

export type MarkedReview = { run: Run; mark: Region | Moment }
export type AttachMark = (selection: MarkedReview) => void

const narrowScreen = window.matchMedia('(max-width: 960px)')
function subscribeLayout(change: () => void) {
  narrowScreen.addEventListener('change', change)
  return () => narrowScreen.removeEventListener('change', change)
}

export function useNarrowScreen() {
  return useSyncExternalStore(subscribeLayout, () => narrowScreen.matches)
}

export function ChatWorkspace({
  toolbar,
  composer,
  inbox,
  narrow,
  route,
  state,
  task,
  refresh,
  pilot,
  renderReview,
}: {
  state: State
  toolbar: (panes: ReactNode) => ReactNode
  composer?: ReactNode
  inbox?: ReactNode
  narrow: boolean
  route: unknown
  task?: Task
  refresh: () => Promise<void>
  pilot: (id: string) => void
  renderReview: (run: Run, attach?: AttachMark) => ReactNode
}) {
  const [focus, setFocus] = useState<{
    route: unknown
    review?: string
    pane: 'chat' | 'split' | 'review'
  }>()
  // A newly verified change opens alongside its conversation on wide screens.
  const preferred =
    focus && focus.route === route && focus.review === task?.review ? focus.pane : 'split'
  const mode = narrow && (!task?.review || preferred === 'split') ? 'chat' : preferred
  const setMode = (pane: 'chat' | 'split' | 'review') =>
    setFocus({ route, review: task?.review, pane })
  const [picked, pick] = useState<{ latest?: string; id: string }>()
  const [selection, attach] = useState<MarkedReview>()
  const [width, resize] = useState(50)
  const id = picked && picked.latest === task?.review ? picked.id : task?.review
  const run = task && state.runs.find((r) => r.id === id && r.checks?.length)
  function open(id: string) {
    pick({ latest: task?.review, id })
    setMode(narrow ? 'review' : 'split')
  }
  const title = task?.title ?? 'New chat'
  const panes = (
    <div className="pane-switch">
      <button
        title="Review"
        aria-label="Review"
        aria-pressed={mode === 'review'}
        onClick={() => setMode('review')}
      >
        <PanelsTopLeft />
        {narrow && 'Review'}
      </button>
      {!narrow && (
        <button
          aria-pressed={mode === 'split'}
          onClick={() => setMode('split')}
          title="Split view"
          aria-label="Split view"
        >
          <Columns2 />
        </button>
      )}
      <button
        title="Chat"
        aria-label="Chat"
        aria-pressed={mode === 'chat'}
        onClick={() => setMode('chat')}
      >
        <MessageCircle />
        {narrow && 'Chat'}
      </button>
    </div>
  )
  const adjust = (n: number) => resize(Math.min(55, Math.max(28, n)))
  return (
    <div
      className={'conversation mode-' + mode}
      style={{ '--chat-width': width + '%' } as CSSProperties}
    >
      {narrow ? (
        <header className="chat-heading">
          <h1 title={title}>{title}</h1>
          {run && panes}
        </header>
      ) : (
        toolbar(panes)
      )}
      <section className={task ? 'chat-review' : 'chat-review inbox'} aria-label="Change review">
        {!task ? (
          inbox
        ) : !run ? (
          <div className="empty review-placeholder">
            <PanelsTopLeft />
            <h2>{task.status === 'verifying' ? 'Verifying changes' : 'No review yet'}</h2>
            <p>Changes from this chat will appear here after verification.</p>
          </div>
        ) : (
          renderReview(
            run,
            run.id === task.review && run.task === task.id && state.agents?.includes(task.agent)
              ? (value) => {
                  attach(value)
                  setMode(narrow ? 'chat' : 'split')
                }
              : undefined,
          )
        )}
      </section>
      <div
        className="chat-divider"
        role="separator"
        aria-label="Chat width"
        aria-orientation="vertical"
        aria-valuenow={Math.round(width)}
        aria-valuemin={28}
        aria-valuemax={55}
        tabIndex={0}
        onDoubleClick={() => resize(50)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            adjust(width + (e.key === 'ArrowLeft' ? 2 : -2))
          }
        }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          const box = e.currentTarget.parentElement!.getBoundingClientRect()
          adjust(((box.right - e.clientX) * 100) / box.width)
        }}
      />
      {task ? (
        <TaskThread
          state={state}
          task={task}
          refresh={refresh}
          review={open}
          pilot={pilot}
          selection={selection}
          clearSelection={() => attach(undefined)}
        />
      ) : (
        <div className="composer-pane">{composer}</div>
      )}
    </div>
  )
}
