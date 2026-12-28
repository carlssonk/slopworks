import { useState } from 'react'
import { Clock3, Play, Pause, Square, ArrowUpRight, Plus, Compass } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { State } from './model'
import type { Plan, Settings } from '../server/autonomy'
import { labels } from './shared'
import { request } from './request'
import './autonomy.css'

const times = { now: 'Start now', available: 'When a slot opens', once: 'Once', daily: 'Daily' }
const sources = {
  guidance: 'Repository guidance',
  preferences: 'Saved preferences',
  decisions: 'Approvals, redirects and rejection reasons',
  failures: 'Failed run diagnostics',
}
const limits = [
  ['minutes', 'Minutes', 240, 10],
  ['calls', 'Provider calls', 50, 5],
  ['retries', 'Retries', 2, 1],
  ['objectives', 'Objectives', 10, 1],
  ['pending', 'Pending reviews', 10, 1],
] as const
const stamp = (time: number, zone: string) =>
  new Date(time).toLocaleString(undefined, {
    timeZone: zone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
const agent = (connection: Settings['connection']) =>
  connection === 'External agent' ? 'Configured adapter' : connection + ' · Subscription'

type Props = {
  state: State
  refresh: () => Promise<void>
  open: (id: string) => void
  agents: () => void
}
export function Autonomy({ state, refresh, open, agents }: Props) {
  const { plans = [], sessions = [] } = state.autonomy ?? {}
  const projects = state.projects.filter(
    (p) => !p.repository && p.runner?.kind === 'browser' && !p.runner.web,
  )
  const connection = state.autonomyConnection
  const [editing, edit] = useState<Partial<Plan> | null>(
    plans.length ? null : { id: crypto.randomUUID() },
  )
  const [selected, select] = useState<string[]>([])
  const [when, schedule] = useState<Settings['when']>('now')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const canCreate = !!connection && projects.length > 0
  const name = (id: string) =>
    [...state.projects, ...(state.disconnected ?? [])].find((p) => p.id === id)?.name ??
    'Disconnected project'
  function configure(plan?: Plan) {
    edit({ ...plan, id: crypto.randomUUID() })
    select(plan?.projects.map((p) => p.id) ?? [])
    schedule('now')
    window.scrollTo(0, 0)
  }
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
      <div className="between wrap">
        <p>Give Solo a standing goal. Every change waits for your review.</p>
        {!editing && canCreate && (
          <Button onClick={() => configure()}>
            <Plus />
            New plan
          </Button>
        )}
      </div>
      {!canCreate && (
        <section className="card project">
          {!connection && (
            <p>
              Choose a local subscription in Agents or configure a local adapter. Autonomy keeps the
              same connection for the whole plan.
            </p>
          )}
          {!projects.length && (
            <p>Connect a local browser project with editable files to get started.</p>
          )}
          <div>
            <Button variant="outline" onClick={agents}>
              Open Agents
            </Button>
          </div>
        </section>
      )}
      {editing && canCreate && (
        <form
          key={editing.id}
          className="card project"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const scopes = projects
              .filter((p) => selected.includes(p.id))
              .map((p) => ({
                id: p.id,
                version: p.version ?? p.id,
                files: form.getAll('files-' + p.id).map(String),
              }))
            if (!scopes.length || scopes.some((p) => !p.files.length)) {
              setError('Select at least one editable file for each project.')
              return
            }
            const settings = {
              id: editing.id ?? crypto.randomUUID(),
              goal: form.get('goal'),
              avoid: form.get('avoid'),
              connection,
              projects: scopes,
              inputs: form.getAll('inputs'),
              when,
              at: form.get('at') ?? '',
              zone,
              ...Object.fromEntries(limits.map(([key]) => [key, Number(form.get(key))])),
            }
            if (await send({ action: 'create', settings })) {
              edit(null)
              window.scrollTo(0, 0)
            }
          }}
        >
          <div className="between wrap">
            <h2 className="row">
              <Compass />
              Standing goal
            </h2>
            <span className="auto-meta">Solo · {agent(connection!)}</span>
          </div>
          <label>
            What should the agent improve?
            <Textarea
              name="goal"
              defaultValue={editing.goal}
              required
              maxLength={400}
              placeholder="Find and fix small problems that make the controls hard to use. Preserve the visual style."
            />
          </label>
          <label>
            Areas to avoid (optional)
            <Input
              name="avoid"
              maxLength={400}
              defaultValue={editing.avoid}
              placeholder="Keep the layout and keyboard shortcuts intact"
            />
          </label>
          <div className="auto-stack">
            <strong>Projects and editable files</strong>
            <p>
              Only checked files are sent as source and may be changed. Exclusions above guide the
              agent. Uncheck files to enforce a boundary.
            </p>
            {projects.map((p) => {
              const chosen = selected.includes(p.id)
              const previous = editing.projects?.find((item) => item.id === p.id)
              return (
                <div className="auto-scope" key={p.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={chosen}
                      onChange={() =>
                        select(chosen ? selected.filter((id) => id !== p.id) : [...selected, p.id])
                      }
                    />
                    {p.name}
                  </label>
                  {chosen && (
                    <div className="auto-files">
                      {p.editable.map((file) => (
                        <label key={file}>
                          <input
                            name={'files-' + p.id}
                            type="checkbox"
                            value={file}
                            defaultChecked={previous ? previous.files.includes(file) : true}
                          />
                          {file}
                        </label>
                      ))}
                      {!!p.guidance?.length && <p>Optional guidance · {p.guidance.join(', ')}</p>}
                      <p>
                        Checks ·{' '}
                        {[
                          p.runner?.setup?.join(' '),
                          p.runner?.check?.join(' '),
                          'Desktop and mobile browser demo',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          <div className="auto-stack">
            <strong>Optional context</strong>
            <div className="auto-grid">
              {Object.entries(sources).map(([key, label]) => (
                <label key={key}>
                  <input
                    name="inputs"
                    type="checkbox"
                    value={key}
                    defaultChecked={editing.inputs?.some((i) => i === key)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <p>
              Includes the project instructions, check settings, rendered UI and proposed diff. Uses
              functional verification only. No visual reviewer or automatic publication.
            </p>
          </div>
          <div className="auto-grid">
            <label>
              Start
              <NativeSelect
                aria-label="Start"
                value={when}
                onChange={(e) => schedule(e.target.value as Settings['when'])}
              >
                {Object.entries(times).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {(when === 'daily' || when === 'once') && (
              <label>
                First start · {zone}
                <Input type="datetime-local" name="at" required />
              </label>
            )}
          </div>
          <div className="auto-stack">
            <strong>Limits per session</strong>
            <div className="auto-limits">
              {limits.map(([key, label, max, initial]) => (
                <label key={key}>
                  {label}
                  <Input
                    name={key}
                    type="number"
                    min={key === 'retries' ? 0 : 1}
                    max={max}
                    required
                    defaultValue={editing[key] ?? initial}
                  />
                </label>
              ))}
            </div>
            <p>
              One candidate per project. The pending limit counts all open reviews. A typical change
              takes three calls. Retries also count toward the call limit. Cost is unavailable.
            </p>
            <p>
              The local runner must stay awake.{' '}
              {when === 'now'
                ? 'If all slots are busy, this session ends.'
                : 'Waiting for capacity uses the time budget. Missed windows expire.'}{' '}
              {when === 'daily' && 'Daily sessions repeat until paused or stopped. '}
              {connection === 'External agent' &&
                when !== 'now' &&
                'Adapter plans pause on runner restart.'}
            </p>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="end wrap">
            {plans.length > 0 && (
              <Button type="button" variant="outline" onClick={() => edit(null)}>
                Cancel
              </Button>
            )}
            <Button type="submit" disabled={sending || !selected.length}>
              <Play />
              {when === 'now'
                ? 'Start session'
                : when === 'available'
                  ? 'Wait for capacity'
                  : when === 'once'
                    ? 'Schedule session'
                    : 'Schedule daily sessions'}
            </Button>
          </div>
        </form>
      )}
      {!editing && error && <p role="alert">{error}</p>}
      {plans.map((plan) => {
        const active = sessions.find((s) => s.plan === plan.id && !s.ended)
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
                      ? 'Finished'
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
                {canCreate && !active && (
                  <Button size="sm" variant="outline" onClick={() => configure(plan)}>
                    Use again
                  </Button>
                )}
              </div>
            </div>
            <h2>{plan.goal}</h2>
            <p>
              {plan.projects.map((p) => name(p.id)).join(' · ')} · Solo · {agent(plan.connection)}
            </p>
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
                    {name(p.id)} · {plan.branches[p.id]} · {p.files.join(', ')}
                  </p>
                ))}
                <p>
                  {times[plan.when]} · {plan.zone}
                </p>
                {plan.avoid && <p>Avoid · {plan.avoid}</p>}
                <p>Extra context · {plan.inputs.map((i) => sources[i]).join(', ') || 'None'}</p>
                <p>{limits.map(([k, label]) => label + ' ' + plan[k]).join(' · ')}</p>
              </div>
            </details>
            {sessions
              .filter((s) => s.plan === plan.id)
              .map((s) => (
                <div key={s.id} className="auto-session auto-stack">
                  <strong>{s.reason}</strong>
                  <p>
                    {stamp(s.started, plan.zone)} ·{' '}
                    {Math.max(0, Math.round(((s.ended ?? Date.now()) - s.started) / 1000))}s ·{' '}
                    {s.calls}/{plan.calls} calls · {s.retries}/{plan.retries} retries ·{' '}
                    {s.objectives}/{plan.objectives} objectives
                  </p>
                  {!s.ended && <p>Stops by {stamp(s.deadline, plan.zone)}</p>}
                  {s.findings.map((f) => (
                    <div key={f.project} className="auto-stack">
                      <p>
                        <b>{name(f.project)}</b> · {f.note}
                      </p>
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
