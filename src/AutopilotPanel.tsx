import { useState } from 'react'
import { ChevronRight, Repeat2, Square } from 'lucide-react'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { CopyMessage } from './Handoff'
import { Modal, labels } from './shared'
import { autopilotModes, type State } from './model'
import type { Progress } from './autopilot'
import './autopilot.css'

function count(p: Progress) {
  return p.limit
    ? p.completed + ' of ' + p.limit + ' changes'
    : p.completed + (p.completed === 1 ? ' change' : ' changes')
}

function timing(p: Progress) {
  if (p.until)
    return (
      'Until ' +
      new Date(p.until).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    )
  return p.limit ? '' : 'Until stopped'
}

function activity(p: Progress) {
  if (p.phase === 'choose') return 'Choosing the first task'
  return (
    p.reason ??
    (p.phase === 'recommend'
      ? 'Waiting for recommendations'
      : p.phase === 'verify'
        ? 'Verifying change'
        : p.task)
  )
}

export function PilotBar({
  p,
  project,
  open,
  stop,
  disabled,
}: {
  p: Progress
  project: string
  open: () => void
  stop: () => void
  disabled: boolean
}) {
  return (
    <section className="pilot-bar" aria-label={'Autopilot for ' + project}>
      <button onClick={open} className="pilot-summary">
        <Repeat2 />
        <span>
          <strong>Autopilot · {count(p)}</strong>
          <small>
            {project} · {activity(p)}
          </small>
        </span>
        <ChevronRight />
      </button>
      <Button
        size="sm"
        variant="outline"
        aria-label="Stop Autopilot"
        disabled={disabled}
        onClick={stop}
      >
        <Square /> Stop
      </Button>
    </section>
  )
}

export function usePilotSettings() {
  const [mode, setMode] = useState<(typeof autopilotModes)[number]>('focused')
  const [limit, setLimit] = useState('3')
  const [time, setTime] = useState('none')
  const [date, setDate] = useState('')
  const [continuous, setContinuous] = useState(false)
  const until = new Date(date).getTime()
  const validTime = time !== 'date' || until > Date.now()
  const validCount = !limit || (Number.isSafeInteger(Number(limit)) && Number(limit) > 0)
  const allowed = continuous || (validCount && validTime && (!!limit || time !== 'none'))
  const fields = (
    <div className="pilot-limits">
      <fieldset className="pilot-modes">
        <legend>Autopilot mode</legend>
        {autopilotModes.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="autopilot-mode"
              checked={mode === value}
              onChange={() => setMode(value)}
            />
            {value === 'focused' ? 'Focused' : 'Open-ended'}
          </label>
        ))}
      </fieldset>
      <p>
        {mode === 'focused'
          ? 'Keep improving the same feature after the first task.'
          : 'After the first task, look for improvements across the project.'}
      </p>
      {!continuous && (
        <>
          <div className="pilot-fields">
            <label>
              Change limit
              <Input
                value={limit}
                placeholder="No limit"
                min={1}
                type="number"
                step={1}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            <label>
              Time limit
              <select value={time} onChange={(e) => setTime(e.target.value)}>
                <option value="none">No timer</option>
                <option value="30">30 minutes</option>
                <option value="60">1 hour</option>
                <option value="120">2 hours</option>
                <option value="240">4 hours</option>
                <option value="date">Stop at…</option>
              </select>
            </label>
          </div>
          {time === 'date' && (
            <label>
              Stop at local time
              <Input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          )}
        </>
      )}
      <label className="pilot-continuous">
        <input
          type="checkbox"
          checked={continuous}
          onChange={(e) => setContinuous(e.target.checked)}
        />{' '}
        Run until I stop it
      </label>
      {continuous ? (
        <p>There is no automatic cutoff. Agent usage continues while the agent is working.</p>
      ) : !allowed ? (
        <p role="alert">
          {!validTime
            ? 'Choose a future date and time.'
            : 'Enter a positive change limit or choose a timer.'}
        </p>
      ) : (
        <p>
          {limit && time !== 'none'
            ? 'The first limit reached ends the run.'
            : limit
              ? 'The first change counts toward the limit.'
              : 'The agent can submit changes until the time limit.'}
        </p>
      )}
    </div>
  )
  const values = () =>
    continuous
      ? { mode, continuous: true }
      : {
          mode,
          limit: limit ? Number(limit) : undefined,
          until:
            time === 'date'
              ? until
              : time === 'none'
                ? undefined
                : Date.now() + Number(time) * 60000,
        }
  return { mode, fields, values, allowed, limit, time, validTime, until, continuous }
}

function Setup({ project }: { project?: string }) {
  const [request, setRequest] = useState('')
  const { mode, fields, allowed, limit, time, validTime, until, continuous } = usePilotSettings()
  const port = location.port
  const options = [
    '--mode ' + mode,
    project && '--project ' + project,
    port && port !== '4317' && '--port ' + port,
    continuous && '--continuous',
    !continuous && limit && '--limit ' + limit,
    !continuous &&
      time !== 'none' &&
      (time === 'date'
        ? validTime && '--until ' + new Date(until).toISOString()
        : '--minutes ' + time),
    '--json',
  ]
    .filter(Boolean)
    .join(' ')
  const goal = request.trim()
  const command =
    'slopworks autopilot start ' +
    options +
    (goal ? " -- '" + goal.replaceAll("'", "'\\''") + "'" : '')
  const message = [
    'Use Slopworks Autopilot in a separate worktree. ' +
      (mode === 'focused'
        ? 'Keep all follow-ups within the first feature.'
        : 'After the first task, consider improvements across the project.'),
    goal
      ? 'Start with my initial request.'
      : 'If I supply an initial request alongside these instructions, append it as one quoted argument. Otherwise choose the first task yourself and explain why.',
    command,
    'Follow the returned next step. Commit each change and submit it for review. After verification, recommend up to three useful follow-ups in priority order, build the top pick and repeat until stopped. Check status before each task and before committing. Leave approval and release to me. Return review links, warnings and the stop reason.',
  ].join('\n\n')
  return (
    <>
      <div className="pilot-limits">
        <label>
          Initial request (optional)
          <Input
            value={request}
            maxLength={512}
            placeholder="What should Autopilot work on first?"
            onChange={(e) => setRequest(e.target.value)}
          />
        </label>
        <p>Leave blank to let your agent choose the first task.</p>
      </div>
      {fields}
      {allowed && (
        <>
          <div className="pilot-prompt">
            <strong>Start in your coding agent</strong>
            <p>
              Paste into your coding agent. Keep the agent and Slopworks running. You review each
              change in order.
            </p>
            <details>
              <summary>Preview instructions</summary>
              <p>{message}</p>
            </details>
          </div>
          <div className="end wrap">
            <CopyMessage key={message} message={message} label="Copy Autopilot instructions" />
          </div>
        </>
      )}
    </>
  )
}

export function AutopilotPanel({
  state,
  session,
  project,
  close,
  stop,
  disabled,
  view,
  setup,
}: {
  state: State
  session?: Progress
  project?: string
  close: () => void
  stop: (id: string) => void
  disabled: boolean
  view: (id: string) => void
  setup: () => void
}) {
  const p = session
  const direct = !!p && state.tasks?.some((t) => t.autopilot === p.id)
  const items = state.runs.filter((r) => p && r.autopilot?.id === p.id).reverse()
  return (
    <Modal title="Autopilot" close={close}>
      {p ? (
        <>
          <div className="pilot-status">
            <strong>
              {p.mode === 'focused' ? 'Focused' : 'Open-ended'}
              {p.goal && ' · ' + p.goal}
            </strong>
            {p.selectionReason && <p>{p.selectionReason}</p>}
            <p>{[count(p), p.reason ?? timing(p)].filter(Boolean).join(' · ')}</p>
            {p.limit && (
              <progress aria-label="Verified changes" max={p.limit} value={p.completed} />
            )}
            {!p.reason && (
              <p>
                {p.task ? 'Current task · ' : ''}
                {activity(p)}
              </p>
            )}
          </div>
          {items.length > 0 && (
            <div className="pilot-history">
              {items.map((r) => (
                <button key={r.id} onClick={() => view(r.id)}>
                  <span>{r.autopilot?.step}</span>
                  <div>
                    <strong>{r.goal}</strong>
                    <small>{labels[r.status]}</small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {p.reason ? (
            <div className="end">
              <Button onClick={setup}>
                <Repeat2 /> New Autopilot
              </Button>
            </div>
          ) : (
            <>
              <p>
                {direct
                  ? 'Stopping ends the active coding task. Any submitted reviews stay in the feed.'
                  : 'Stopping blocks new Autopilot submissions and keeps your reviews. Your coding agent checks for the stop between steps.'}
              </p>
              <div className="end wrap">
                <Button disabled={disabled} variant="outline" onClick={() => stop(p.id)}>
                  <Square /> Stop Autopilot
                </Button>
                {!direct && state.access !== 'phone' && (
                  <CopyMessage
                    message={
                      'Continue my existing Slopworks Autopilot session. Check slopworks autopilot status ' +
                      p.id +
                      (location.port && location.port !== '4317'
                        ? ' --port ' + location.port
                        : '') +
                      ' --json and follow the returned next step in the same worktree. Leave release to me.'
                    }
                    label="Copy resume instructions"
                  />
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <Setup project={project} />
      )}
    </Modal>
  )
}
