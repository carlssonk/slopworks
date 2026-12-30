import { useState } from 'react'
import { Clock3, Play, Pause, Square, ArrowUpRight, Plane } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import {
  permitted,
  repoNames,
  noBuildReason,
  autonomyTitle,
  taskKind,
  supportsDiscovery,
  type State,
  type Project,
} from './model'
import type { Plan, Settings } from '../server/autonomy'
import { labels, IdeaGuidance } from './shared'
import { request } from './request'
import './autonomy.css'

const times = { now: 'Start now', available: 'When a slot opens', once: 'Once', daily: 'Daily' }
const stamp = (time: number, zone: string) =>
  new Date(time).toLocaleString(undefined, {
    timeZone: zone,
    year: new Date(time).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
const agent = (connection: Settings['connection']) =>
  connection === 'Codex CLI'
    ? 'Codex · Current CLI login · Provider charges may apply'
    : connection === 'Cloud agent'
      ? 'Managed adapter · API charges may apply'
      : connection === 'External agent'
        ? 'Configured adapter'
        : connection === 'Claude Code Cloud'
          ? 'Claude Code Cloud · Configured routine'
          : connection + ' · Subscription'

export type Mode = NonNullable<Settings['mode']>
export type When = Settings['when']
export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
export function TaskModes({
  mode,
  change,
  disabled,
}: {
  mode: Mode
  change: (mode: Mode) => void
  disabled: boolean
}) {
  return (
    <div className="task-approach">
      <span id="approach-label">Approach</span>
      <div
        className="auto-modes"
        role="radiogroup"
        aria-labelledby="approach-label"
        aria-describedby="approach-summary"
      >
        {(['objective', 'standing', 'wildcard'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="mode"
              value={value}
              checked={mode === value}
              onChange={() => change(value)}
              disabled={disabled}
            />
            {taskKind(value)}
          </label>
        ))}
      </div>
      <p className="auto-meta" id="approach-summary" aria-live="polite">
        {mode === 'objective'
          ? 'The agent implements your request and verifies the result.'
          : mode === 'standing'
            ? 'The agent finds ways to reach your goal and can implement one improvement per session.'
            : 'The agent chooses what to improve using project guidance and code. Your prompt is not sent.'}
      </p>
    </div>
  )
}

export function DiscoveryFields({
  mode,
  project,
  previous,
}: {
  mode: Mode
  project: Project
  previous?: Plan
}) {
  const files = permitted(project)
  const { principles = [], goals = [] } = project.wildcard ?? {}
  return (
    <fieldset className="task-fields" disabled={mode === 'objective'} hidden={mode === 'objective'}>
      {mode === 'wildcard' && (
        <div className="auto-stack auto-scope task-guidance">
          {goals.length + principles.length === 0 ? (
            <p>
              No goals or principles saved. The agent will use repository evidence. Add guidance in
              project settings to steer its choices.
            </p>
          ) : (
            <>
              {goals.map((goal) => (
                <p key={goal}>
                  <b>Project goal</b> · {goal}
                </p>
              ))}
              {principles.map((rule) => (
                <p key={rule}>
                  <b>Design principle</b> · {rule}
                </p>
              ))}
            </>
          )}
        </div>
      )}
      <label>
        Areas to avoid (optional)
        <Input
          name="avoid"
          maxLength={400}
          defaultValue={previous?.avoid}
          placeholder="Keep existing keyboard shortcuts"
        />
      </label>
      <p className="auto-meta">
        {project.repository
          ? 'Full repository'
          : files.length + ' approved ' + (files.length === 1 ? 'file' : 'files')}
        {project.linked?.length ? ' across ' + repoNames(project).length + ' repositories' : ''} ·
        From project settings
      </p>
    </fieldset>
  )
}

export function ScheduleFields({
  state,
  mode,
  when,
  change,
  previous,
  busy,
}: {
  busy: boolean
  state: State
  mode: Mode
  when: When
  change: (when: When) => void
  previous?: Plan
}) {
  const discovery = mode !== 'objective'
  const connection = state.autonomyConnection
  return (
    <>
      <div className={'auto-grid' + (discovery ? '' : ' task-time')}>
        <label>
          When
          <NativeSelect
            aria-label="When"
            value={when}
            onChange={(e) => change(e.target.value as When)}
          >
            {Object.entries(times).map(([key, label]) => (
              <option
                key={key}
                value={key}
                disabled={busy && (key === 'now' || key === 'available')}
              >
                {label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label hidden={!discovery}>
          Minutes
          <Input
            disabled={!discovery}
            name="minutes"
            type="number"
            min={1}
            max={240}
            required
            defaultValue={previous?.minutes ?? 30}
          />
        </label>
        {(when === 'daily' || when === 'once') && (
          <label className="task-date">
            {when === 'daily' ? 'First start' : 'Start'} · {zone}
            <Input type="datetime-local" name="at" required />
          </label>
        )}
      </div>
      {(discovery || when !== 'now') && (
        <div className="auto-stack auto-meta">
          <p>
            {connection && agent(connection)} · Every change waits for your review. A pending review
            blocks new sessions.
          </p>
          <p>
            {state.cloud
              ? !state.target || state.target.machine === 'routine'
                ? 'The hosted scheduler runs with your computer offline.'
                : 'Keep the selected personal runner online.'
              : 'Keep the local runner awake.'}{' '}
            {when !== 'now' &&
              'Waiting for capacity counts toward the ' +
                (discovery ? 'session limit' : Math.max(30, state.timeout) + '-minute window') +
                '. Missed windows expire.'}{' '}
            {when === 'daily' && 'Repeats daily until paused or stopped. '}
            {connection === 'External agent' &&
              when !== 'now' &&
              'Adapter schedules pause on runner restart.'}
          </p>
        </div>
      )}
    </>
  )
}

type Props = {
  activeProject?: string
  state: State
  refresh: () => Promise<void>
  open: (id: string) => void
  reuse: (project: Project, plan: Plan) => void
}
export function ScheduledTasks({ state, refresh, open, reuse, activeProject }: Props) {
  const { plans: allPlans = [], sessions = [] } = state.autonomy ?? {}
  const plans = allPlans.filter(
    (plan) => !activeProject || plan.projects.some((p) => p.id === activeProject),
  )
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const name = (id: string) =>
    [...state.projects, ...(state.disconnected ?? [])].find((p) => p.id === id)?.name ??
    'Disconnected project'
  async function send(body: object) {
    setError('')
    setSending(true)
    try {
      await request('autonomy', body)
      await refresh()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="autonomy">
      {!plans.length && (
        <section className="card project">
          <h2>No scheduled tasks yet</h2>
          <p>
            Choose New task to schedule work. Explore and Autopilot sessions also appear here when
            you start them immediately.
          </p>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {plans.map((plan) => {
        const destinations = state.projects.filter(
          (p) =>
            (!activeProject || p.id === activeProject) &&
            plan.projects.some((item) => item.id === p.id),
        )
        const history = sessions.filter((s) => s.plan === plan.id)
        const active = history.find((s) => !s.ended)
        return (
          <section className="card project" key={plan.id}>
            <div className="between wrap">
              <strong className="row">
                <Clock3 size={16} />
                {active
                  ? 'Working'
                  : plan.stopped
                    ? 'Stopped'
                    : !plan.next
                      ? history[0]?.objectives === 0
                        ? 'No build started'
                        : 'Finished'
                      : plan.enabled
                        ? plan.next <= Date.now()
                          ? 'Waiting for capacity'
                          : times[plan.when]
                        : 'Paused'}
              </strong>
              <div className="row wrap">
                {plan.next && !plan.stopped && (
                  <Button
                    disabled={sending}
                    variant="outline"
                    size="sm"
                    onClick={() => send({ action: plan.enabled ? 'pause' : 'resume', id: plan.id })}
                  >
                    {plan.enabled ? <Pause /> : <Play />}
                    {plan.enabled ? (active ? 'Pause future sessions' : 'Pause') : 'Resume'}
                  </Button>
                )}
                {(active || plan.next) && !plan.stopped && (
                  <Button
                    disabled={sending}
                    variant="outline"
                    size="sm"
                    onClick={() => send({ action: 'stop', id: plan.id })}
                  >
                    <Square />
                    Stop
                  </Button>
                )}
                {state.autonomyConnection &&
                  !active &&
                  destinations.map(
                    (project) =>
                      (plan.mode === 'objective' || supportsDiscovery(project)) && (
                        <Button
                          key={project.id}
                          size="sm"
                          variant="outline"
                          onClick={() => reuse(project, plan)}
                        >
                          Use again{destinations.length > 1 ? ' in ' + project.name : ''}
                        </Button>
                      ),
                  )}
              </div>
            </div>
            <h2 className="row">
              {plan.mode === 'wildcard' && <Plane size={18} />}
              {autonomyTitle(plan)}
            </h2>
            <p>
              {plan.mode !== 'wildcard' && taskKind(plan.mode) + ' · '}
              {plan.projects.map((p) => name(p.id)).join(' · ')} · {agent(plan.connection)}
            </p>
            {plan.pauseReason && !plan.enabled && !plan.stopped && <p>{plan.pauseReason}</p>}
            {plan.next && plan.enabled && (
              <p>
                Next window · {stamp(plan.next, plan.zone)} –{' '}
                {stamp(plan.next + plan.minutes * 60000, plan.zone)}
              </p>
            )}
            <details>
              <summary>Permissions and limits</summary>
              <div className="auto-stack mt-2">
                {plan.projects.map((p) => (
                  <p key={p.id}>
                    {name(p.id)} · {plan.branches[p.id]} · {p.files.length} approved files
                  </p>
                ))}
                <p>
                  {times[plan.when]} · {plan.zone}
                </p>
                {plan.repositories &&
                  destinations.map((project) => (
                    <p key={project.id}>
                      Repositories ·{' '}
                      {repoNames(project)
                        .filter((r) => plan.repositories!.includes(r.id))
                        .map((r) => r.key)
                        .join(', ')}
                    </p>
                  ))}
                {plan.avoid && <p>Avoid · {plan.avoid}</p>}
                <p>
                  Up to {plan.minutes} minutes · {plan.calls} calls · {plan.retries} retries
                </p>
              </div>
            </details>
            {history.map((s) => (
              <div key={s.id} className="auto-session auto-stack">
                <strong>
                  {s.reason === 'No eligible changes started.'
                    ? noBuildReason(s.findings)
                    : s.reason}
                </strong>
                <p>
                  {stamp(s.started, plan.zone)} ·{' '}
                  {Math.max(0, Math.round(((s.ended ?? Date.now()) - s.started) / 1000))}s ·{' '}
                  {s.calls}/{plan.calls} calls · {s.retries}/{plan.retries} retries · {s.objectives}
                  /{plan.objectives} tasks
                </p>
                {!s.ended && <p>Stops by {stamp(s.deadline, plan.zone)}</p>}
                {plan.mode === 'objective' &&
                  state.runs
                    .filter(
                      (r) =>
                        r.autonomy === s.id &&
                        (!activeProject || r.project === activeProject) &&
                        r.checks?.length,
                    )
                    .map((run) => (
                      <div key={run.id}>
                        <Button size="sm" variant="outline" onClick={() => open(run.id)}>
                          View change <ArrowUpRight />
                        </Button>
                      </div>
                    ))}
                {s.findings
                  .filter((f) => !activeProject || f.project === activeProject)
                  .map((f) => (
                    <div key={f.project} className="auto-stack">
                      <p>
                        <b>{name(f.project)}</b>
                        {s.reason !== f.note &&
                          !(
                            s.reason === 'No eligible changes started.' && s.findings.length === 1
                          ) && <> · {f.note}</>}
                      </p>
                      {f.discoverySources && (
                        <details>
                          <summary>
                            Discovery received {f.discoverySources.supplied} of{' '}
                            {f.discoverySources.total} approved files
                          </summary>
                          <p>
                            {f.discoverySources.paths.join(', ')}
                            {f.discoverySources.supplied > f.discoverySources.paths.length && ' …'}
                          </p>
                        </details>
                      )}
                      {f.ideas.map((i) => {
                        const run = state.runs.find((r) => r.id === i.run)
                        return (
                          <div className="auto-scope auto-stack" key={i.id}>
                            <div className="between wrap">
                              <strong>
                                {i.dismissed
                                  ? 'Dismissed'
                                  : run
                                    ? labels[run.status]
                                    : 'Suggestion'}{' '}
                                · {i.goal}
                              </strong>
                              {run?.checks?.length ? (
                                <Button size="sm" variant="outline" onClick={() => open(run.id)}>
                                  View change
                                  <ArrowUpRight />
                                </Button>
                              ) : (
                                !run &&
                                !i.dismissed && (
                                  <Button
                                    disabled={sending}
                                    size="sm"
                                    variant="outline"
                                    onClick={() => send({ action: 'dismiss', id: i.id })}
                                  >
                                    Dismiss idea
                                  </Button>
                                )
                              )}
                            </div>
                            <p>
                              {i.benefit} {i.reason}
                            </p>
                            <details>
                              <summary>Evidence and checks</summary>
                              <div className="auto-stack mt-2">
                                <IdeaGuidance idea={i} />
                                <p>{i.evidence}</p>
                                <code>
                                  {i.file} · {i.quote}
                                </code>
                                <p>Expected · {i.test}</p>
                                <p>
                                  Impact {i.impact}/3 · Confidence {i.confidence}/3 · Risk {i.risk}
                                  /3 · Effort {i.effort}/3
                                </p>
                                {run?.checks?.map((check, index) => (
                                  <p key={index}>{check}</p>
                                ))}
                              </div>
                            </details>
                          </div>
                        )
                      })}
                    </div>
                  ))}
              </div>
            ))}
          </section>
        )
      })}
    </div>
  )
}
