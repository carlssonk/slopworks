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
import { Modal, ago, labels } from './shared'
import { agentNames, repoNames, taskBusy, type Task, type Agent, type State } from './model'
import { request } from './request'
import { usePilotLimits } from './AutopilotPanel'
import './tasks.css'

// Keep a request ID until the Mac acknowledges it. Re-sending after a lost
// response returns the existing task, even if it has already finished.
export function useTaskPost() {
  const pending = useRef<{ key: string; id: string } | null>(null)
  return async (
    body: {
      text: string
      project?: string
      repository?: string
      agent?: Agent
      review?: string
      autopilot?: object
      region?: object
      moment?: object
      image?: string
    },
    id?: string,
  ) => {
    const key = JSON.stringify([
      id,
      body.project,
      body.repository,
      body.review,
      body.agent,
      body.text,
      body.region,
      body.moment,
      !!body.autopilot,
    ])
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() }
    const path = id ? 'tasks/' + id : 'tasks'
    const result = await request(path, {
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
  const [text, setText] = useState('')
  const [agent, setAgent] = useState<Agent>(state.agents![0])
  const [selected, setSelected] = useState(project ?? '')
  const [repository, setRepo] = useState('')
  const [auto, setAuto] = useState(autopilot)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const limits = usePilotLimits()
  const submit = useTaskPost()
  const p = state.projects.find((p) => p.id === selected)
  const repos = p ? repoNames(p).filter((r) => !r.readOnly) : []
  const current = repos.find((r) => r.id === repository) ?? repos[0]
  const active = state.tasks?.find((t) => t.project === p?.id && taskBusy(t))
  async function send(e: FormEvent) {
    e.preventDefault()
    if (busy || active || !p || !current || !text.trim() || (auto && !limits.allowed)) return
    setBusy(true)
    setError('')
    try {
      const data = await submit({
        text,
        project: p.id,
        repository: current.id,
        agent,
        autopilot: auto ? limits.values() : undefined,
      })
      await started(data.id)
      setText('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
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
        <textarea
          aria-label="Task"
          rows={4}
          maxLength={4000}
          placeholder="What should change?"
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') e.currentTarget.form?.requestSubmit()
          }}
        />
        <div className="task-toolbar">
          <select
            aria-label="Coding agent"
            value={agent}
            onChange={(e) => setAgent(e.target.value as Agent)}
          >
            {state.agents?.map((a) => (
              <option key={a} value={a}>
                {agentNames[a]}
              </option>
            ))}
          </select>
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
            disabled={!current || !text.trim() || busy || !!active || (auto && !limits.allowed)}
          >
            {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        </div>
      </div>
      {auto && (
        <>
          <p>
            {agentNames[agent]} will keep building recommended follow-ups within these limits. You
            approve each release.
          </p>
          {limits.fields}
        </>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : active ? (
        <p>A task is already running in {p?.name}.</p>
      ) : (
        !auto && <p>{agentNames[agent]} works on your Mac. Changes wait for your approval.</p>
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
          <small>{waiting ? task.messages.at(-1)?.text : task.title}</small>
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
}: {
  items: Task[]
  state: State
  open: (id: string) => void
}) {
  return (
    <section className="task-list card" aria-label="Task conversations">
      <h2>Tasks</h2>
      {items.map((t) => {
        const review = state.runs.find((r) => r.id === t.review)
        return (
          <button key={t.id} onClick={() => open(t.id)}>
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
  close,
  review,
  pilot,
}: {
  state: State
  task: Task
  refresh: () => Promise<void>
  close: () => void
  review: (id: string) => void
  pilot: (id: string) => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const reply = useTaskPost()
  const working = taskBusy(task)
  const name = agentNames[task.agent]
  const project = state.projects.find((p) => p.id === task.project)
  const latest = state.runs.find((r) => r.id === task.review)
  const description =
    task.status === 'review' && latest ? labels[latest.status] : status[task.status]
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [task.updated, task.status])
  async function send(action: 'reply' | 'stop' | 'retry') {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'reply') {
        await reply({ text }, task.id)
        setText('')
      } else await request('tasks/' + task.id, { action })
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Task conversation" close={close}>
      <section className="task-thread">
        <div className="between">
          <div>
            <strong>{project?.name ?? 'Disconnected project'}</strong>
            <p>
              {name} · {description}
            </p>
          </div>
          {task.autopilot && (
            <button className="plain" onClick={() => pilot(task.autopilot!)}>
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
              {task.status === 'working' ? name + ' is working…' : 'Verifying the change…'}
            </div>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {(working ||
          task.status === 'question' ||
          task.status === 'failed' ||
          task.status === 'stopped') && (
          <div className="between">
            {working || task.status === 'question' ? (
              <Button size="sm" variant="outline" onClick={() => send('stop')} disabled={busy}>
                <Square /> Stop task
              </Button>
            ) : (
              project && (
                <Button size="sm" variant="outline" onClick={() => send('retry')} disabled={busy}>
                  <RotateCw /> Retry task
                </Button>
              )
            )}
          </div>
        )}
        {!working && project && (
          <form
            className="task-reply"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) void send('reply')
            }}
          >
            <textarea
              rows={2}
              maxLength={4000}
              required
              placeholder={
                task.status === 'question'
                  ? 'Answer ' + name + '…'
                  : 'Ask a question or request a change…'
              }
              aria-label="Reply"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter')
                  e.currentTarget.form?.requestSubmit()
              }}
            />
            <button className="send-task" aria-label="Send reply" disabled={busy || !text.trim()}>
              <ArrowUp />
            </button>
          </form>
        )}
      </section>
    </Modal>
  )
}
