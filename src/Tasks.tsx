import type { StartTask, Reply } from '../server/tasks'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUp,
  ChevronRight,
  CircleHelp,
  LoaderCircle,
  MessageCircle,
  Repeat2,
  Square,
  RotateCw,
  Scan,
} from 'lucide-react'
import { Button } from './components/ui/button'
import type { MarkedReview } from './ChatWorkspace'
import { attachment } from './Handoff'
import { ago, labels } from './shared'
import {
  agentNames,
  repoNames,
  taskBusy,
  terminalEnabled,
  type Task,
  type Agent,
  type State,
} from './model'
import { request, useAction } from './request'
import { usePilotSettings } from './AutopilotPanel'
import { useTaskDraft } from './TaskDraft'
import './tasks.css'

// Keep a request ID until the Mac acknowledges it. Re-sending after a lost
// response returns the existing task, even if it has already finished.
export function useTaskPost() {
  const pending = useRef<{ key: string; id: string } | null>(null)
  return async (...args: [StartTask] | [Omit<Reply, 'action'>, string]) => {
    const [body, id] = args
    // A relative deadline is recalculated on retry. Keep the original request ID.
    const key = JSON.stringify([
      id,
      { ...body, autopilot: 'autopilot' in body && (body.autopilot?.mode ?? false) },
    ])
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() }
    const path = id ? 'tasks/' + id : 'tasks'
    const result = await request<{ id: string }>(path, {
      ...body,
      action: id ? 'reply' : undefined,
      requestId: pending.current.id,
    })
    pending.current = null
    return result
  }
}

const status = {
  working: 'Working',
  verifying: 'Verifying',
  question: 'Needs your reply',
  review: 'Ready for review',
  failed: 'Needs attention',
  stopped: 'Stopped',
  answered: 'Replied',
}

export function TaskComposer({
  state,
  project,
  started,
  autopilot = false,
}: {
  state: State
  project?: string
  started: (id: string) => Promise<void>
  autopilot?: boolean
}) {
  const [choice, setAgent] = useState<Agent>()
  const agent = state.agents?.find((a) => a === choice) ?? state.agents?.at(0)
  const [selected, setSelected] = useState(project ?? '')
  const [repository, setRepo] = useState('')
  const [auto, setAuto] = useState(autopilot)
  const { busy, error, perform } = useAction()
  const limits = usePilotSettings()
  const draft = useTaskDraft(busy, auto)
  const submit = useTaskPost()
  const p = state.projects.find((p) => p.id === selected)
  const available = !!p && terminalEnabled(state, p)
  const repos = p ? repoNames(p).filter((r) => !r.readOnly) : []
  const current = repos.find((r) => r.id === repository) ?? repos[0]
  const active = state.tasks?.find((t) => t.project === p?.id && taskBusy(t))
  const disabled =
    draft.disabled || !!active || !p || !current || !agent || (auto && !limits.allowed)
  function send(e: FormEvent) {
    e.preventDefault()
    if (disabled) return
    void perform(async () => {
      const data = await submit({
        ...draft.body,
        project: p.id,
        repository: current.id,
        agent,
        autopilot: auto ? limits.values() : undefined,
      })
      await started(data.id)
      draft.clear()
    })
  }
  if (!agent) return null
  return (
    <form className="task-compose" onSubmit={send}>
      <div className="task-scope">
        <select
          aria-label="Project"
          required
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value)
            setRepo('')
          }}
        >
          <option value="" disabled>
            Choose project
          </option>
          {state.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {repos.length > 1 && (
          <select
            aria-label="Repository"
            value={current?.id}
            onChange={(e) => setRepo(e.target.value)}
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.key}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="task-entry">
        {draft.preview}
        <textarea
          {...draft.field}
          aria-label={auto ? 'Initial request (optional)' : 'Task'}
          rows={4}
          placeholder={auto ? 'Initial request (optional)' : 'What should change?'}
        />
        <div className="task-toolbar">
          <select
            aria-label="Coding agent"
            value={agent}
            onChange={(e) => setAgent(state.agents?.[e.target.selectedIndex])}
          >
            {state.agents?.map((a) => (
              <option key={a} value={a}>
                {agentNames[a]}
              </option>
            ))}
          </select>
          {draft.picker}
          <button
            type="button"
            className="auto-option"
            aria-pressed={auto}
            onClick={() => setAuto(!auto)}
          >
            <Repeat2 />
            Autopilot
          </button>
          <button
            className="send-task"
            aria-label={auto ? 'Start Autopilot' : 'Send task'}
            title={auto ? 'Start Autopilot' : 'Send task'}
            disabled={disabled}
          >
            {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
      {auto && (
        <>
          <p>
            Leave the request blank to let {agentNames[agent]} choose the first task. You approve
            each release.
          </p>
          {limits.fields}
        </>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : active ? (
        <p>A task is already running in {p?.name}.</p>
      ) : (
        !auto && (
          <p>
            {agentNames[agent]} · {available ? 'Commands and network allowed' : 'File edits only'} ·
            You approve each change.
          </p>
        )
      )}
    </form>
  )
}

export function TaskBar({
  task,
  open,
  stop,
  disabled,
}: {
  task: Task
  open: () => void
  stop: () => void
  disabled: boolean
}) {
  const waiting = task.status === 'question'
  return (
    <section className="pilot-bar" aria-label="Current task">
      <button className="pilot-summary" onClick={open}>
        {waiting ? <CircleHelp /> : <LoaderCircle className="spin" />}
        <span>
          <strong>
            {waiting
              ? agentNames[task.agent] + ' needs your reply'
              : agentNames[task.agent] + ' is working'}
          </strong>
          <small>
            {waiting
              ? task.messages.at(-1)?.text
              : task.activity && task.activity !== 'Working'
                ? task.activity + ' · ' + task.title
                : task.title}
          </small>
        </span>
        <ChevronRight />
      </button>
      {waiting ? (
        <Button size="sm" onClick={open}>
          Reply
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label="Stop task"
          disabled={disabled}
          onClick={stop}
        >
          <Square /> Stop
        </Button>
      )}
    </section>
  )
}

export function TaskList({
  items,
  state,
  open,
  current,
}: {
  current?: string
  items: Task[]
  state: State
  open: (id: string) => void
}) {
  return (
    <section className="task-list card" aria-label="Conversations">
      {items.map((t) => {
        const review = state.runs.find((r) => r.id === t.review)
        return (
          <button
            key={t.id}
            aria-current={current === t.id ? 'page' : undefined}
            onClick={() => open(t.id)}
          >
            {taskBusy(t) ? (
              <LoaderCircle className="spin" />
            ) : t.status === 'question' ? (
              <CircleHelp />
            ) : (
              <MessageCircle />
            )}
            <span>
              <strong>{t.title}</strong>
              <small>
                {agentNames[t.agent]} ·{' '}
                {t.status === 'review' && review ? labels[review.status] : status[t.status]} ·{' '}
                {ago(t.updated)}
              </small>
            </span>
            <ChevronRight />
          </button>
        )
      })}
    </section>
  )
}

export function TaskThread({
  state,
  task,
  refresh,
  selection,
  clearSelection,
  review,
  pilot,
}: {
  state: State
  task: Task
  refresh: () => Promise<void>
  selection?: MarkedReview
  clearSelection: () => void
  review: (id: string) => void
  pilot: (id: string) => void
}) {
  const { busy, error, perform } = useAction()
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (selection) input.current?.focus()
  }, [selection])
  const log = useRef<HTMLDivElement>(null)
  const reply = useTaskPost()
  const draft = useTaskDraft(busy, false, !!selection)
  const pilotId = task.autopilot
  const working = taskBusy(task)
  const question = task.status === 'question'
  const name = agentNames[task.agent]
  const project = state.projects.find((p) => p.id === task.project)
  const latest = state.runs.find((r) => r.id === task.review)
  const canRetry = project && (task.status === 'failed' || task.status === 'stopped')
  const description =
    task.status === 'review' && latest ? labels[latest.status] : status[task.status]
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [task.updated, task.status])
  function send(action: 'reply' | 'stop' | 'retry') {
    if (action === 'reply' && draft.disabled) return
    void perform(async () => {
      if (action === 'reply') {
        if (selection) {
          const { run, mark } = selection
          if (run.id !== task.review || latest?.status !== 'review')
            throw Error(
              'This review has changed. Remove the selection and check the latest version.',
            )
          await reply({
            project: task.project,
            agent: task.agent,
            review: run.id,
            text: draft.body.text,
            region: 'width' in mark ? mark : undefined,
            moment: 'seconds' in mark ? mark : undefined,
            image: await attachment(run.id, mark),
          })
          clearSelection()
        } else await reply(draft.body, task.id)
        draft.clear()
      } else await request('tasks/' + task.id, { action })
      await refresh()
    })
  }
  return (
    <section className="task-thread">
      <div className="between">
        <div>
          <strong>{project?.name ?? 'Disconnected project'}</strong>
          <p>
            {name} · {description}
          </p>
        </div>
        {pilotId && (
          <button className="plain" onClick={() => pilot(pilotId)}>
            <Repeat2 />
            Autopilot
          </button>
        )}
      </div>
      <div className="task-log" role="log" ref={log} aria-label="Conversation">
        {task.messages.map((m, i) => {
          const run = m.review && state.runs.find((r) => r.id === m.review)
          return (
            <div key={i} className={'task-line ' + m.role}>
              {m.role !== 'system' && (
                <small>
                  {m.role === 'agent' ? name : 'You'} · {ago(m.time)}
                </small>
              )}
              {!m.review && m.attachment && (
                <a
                  href={'./api/media/' + task.id + '/' + m.attachment}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img
                    className="task-reference"
                    src={'./api/media/' + task.id + '/' + m.attachment}
                    alt="Reference image"
                  />
                </a>
              )}
              {run && m.role === 'system' ? (
                <button onClick={() => review(run.id)}>
                  <span>
                    <strong>{run.goal}</strong>
                    <small>
                      {labels[run.status]} · v{run.revision}
                    </small>
                  </span>
                  View change <ChevronRight />
                </button>
              ) : (
                <p>{m.text}</p>
              )}
              {run && m.role === 'user' && (
                <button className="plain" onClick={() => review(run.id)}>
                  <Scan />
                  {m.region
                    ? 'Marked screenshot'
                    : m.moment
                      ? 'Frame at ' + m.moment.seconds.toFixed(1) + 's'
                      : 'Feedback'}{' '}
                  · v{run.revision}
                </button>
              )}
            </div>
          )
        })}
        {working && (
          <div className="row task-pending">
            <LoaderCircle className="spin" />
            {task.status === 'working'
              ? (task.activity ?? name + ' is working') + '…'
              : 'Verifying the change…'}
          </div>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {selection && draft.body.text.length > 1200 && (
        <p role="alert">Shorten marked feedback to 1,200 characters.</p>
      )}
      {(working || question || canRetry) && (
        <div className="between">
          <Button
            size="sm"
            variant="outline"
            onClick={() => send(canRetry ? 'retry' : 'stop')}
            disabled={busy}
          >
            {canRetry ? (
              <>
                <RotateCw /> Retry task
              </>
            ) : (
              <>
                <Square /> Stop task
              </>
            )}
          </Button>
        </div>
      )}
      {!working && project && (
        <>
          {selection ? (
            <div className="between mark">
              <button className="plain" onClick={() => review(selection.run.id)}>
                <Scan />
                {'width' in selection.mark ? 'Marked screenshot' : 'Attached frame'} · v
                {selection.run.revision}
              </button>
              <button disabled={busy} onClick={clearSelection}>
                Remove
              </button>
            </div>
          ) : (
            draft.preview
          )}
          <form
            className="task-reply"
            onSubmit={(e) => {
              e.preventDefault()
              send('reply')
            }}
          >
            {!selection && draft.picker}
            <textarea
              {...draft.field}
              ref={input}
              maxLength={selection ? 1200 : 32000}
              rows={2}
              placeholder={
                question ? 'Answer ' + name + '…' : 'Ask a question or request a change…'
              }
              aria-label="Reply"
            />
            <button className="send-task" aria-label="Send reply" disabled={draft.disabled}>
              <ArrowUp />
            </button>
          </form>
        </>
      )}
    </section>
  )
}
