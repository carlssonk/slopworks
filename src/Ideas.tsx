import { useState } from 'react'
import { ArrowUpRight, Bookmark, Pencil } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { NativeSelect } from '@/components/ui/native-select'
import { goalLimit, type State } from './model'
import { inbox, bucket, compareIdeas } from './ideaGroups'
import { permitted } from './model'
import { labels, IdeaGuidance } from './shared'
import { request } from './request'
import './autonomy.css'

export function Ideas({
  state,
  project,
  refresh,
  open,
}: {
  state: State
  project?: string
  refresh: () => Promise<void>
  open: (id?: string) => void
}) {
  const [filter, setFilter] = useState('Open')
  const [editing, edit] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const projects = state.projects.filter((p) => !project || p.id === project)
  if (!projects.length) return <p>Connect a project to collect ideas.</p>
  const groups = projects
    .flatMap((owner) => inbox(state, owner.id).map((group) => ({ ...group, owner })))
    .sort(compareIdeas)
  const matches = groups.filter((g) => bucket(g.first.idea) === filter)
  async function send(group: (typeof groups)[number], action: string, extra?: object) {
    setError('')
    setPending(true)
    try {
      const response = await request('projects/' + group.owner.id + '/ideas', {
        action,
        id: group.first.idea.id,
        version: group.version,
        ...extra,
      })
      await refresh()
      edit('')
      if (response.id) open()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="autonomy">
      <p>
        Suggestions from Explore and Autopilot, grouped by goal or source excerpt. Refinements and
        priorities stay in this inbox until you start a build.
      </p>
      <div className="auto-grid">
        <label>
          Show
          <NativeSelect
            aria-label="Show"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              edit('')
              setError('')
            }}
          >
            {['Open', 'Deferred', 'Dismissed', 'Started'].map((name) => (
              <option key={name} value={name}>
                {name} · {groups.filter((g) => bucket(g.first.idea) === name).length}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      {!matches.length && (
        <p>
          No {filter.toLowerCase()} ideas
          {project ? ' in ' + projects[0].name : ''}.
        </p>
      )}
      {matches.map((group) => {
        const {
          owner: p,
          first: { idea },
          entries,
        } = group
        const goal = idea.draft ?? idea
        const run = state.runs.find((r) => r.id === idea.run)
        const connection = state.agent ?? 'Cloud agent'
        const key = p.id + '/' + idea.id
        const active = editing === key
        return (
          <section className="card project" key={key + '-' + group.version}>
            <div className="between wrap">
              <strong>
                {!project && p.name + ' · '}
                {idea.priority ? 'Priority · ' : ''}
                {entries.length} {entries.length === 1 ? 'report' : 'reports'}
              </strong>
              <p>
                Risk {idea.risk}/3 · Effort {idea.effort}/3 · Confidence {idea.confidence}/3
              </p>
            </div>
            <h2>{goal.goal}</h2>
            <p>{idea.benefit}</p>
            <p>
              <strong>Proposed check</strong> · {goal.test}
            </p>
            <details>
              <summary>Evidence and history</summary>
              {entries.map(({ idea: i, base, time }) => (
                <div key={i.id} className="auto-stack auto-scope mt-2">
                  <strong>{i.goal}</strong>
                  <p>
                    {new Date(time).toLocaleString()} · {base?.slice(0, 8)}
                  </p>
                  <IdeaGuidance idea={i} />
                  <p>{i.evidence}</p>
                  <code>
                    {i.file} · {i.quote}
                  </code>
                  <p>{i.reason}</p>
                  <p>Original check · {i.test}</p>
                </div>
              ))}
            </details>
            {run ? (
              <div className="row wrap">
                <strong>{labels[run.status]}</strong>
                {run.checks?.length ? (
                  <Button variant="outline" onClick={() => open(run.id)}>
                    View change <ArrowUpRight />
                  </Button>
                ) : (
                  <p>{run.error || 'See Activity for progress.'}</p>
                )}
              </div>
            ) : filter !== 'Open' ? (
              <div>
                <Button variant="outline" disabled={pending} onClick={() => send(group, 'reopen')}>
                  Reopen
                </Button>
              </div>
            ) : active ? (
              <form
                className="auto-stack"
                onSubmit={async (e) => {
                  e.preventDefault()
                  const form = new FormData(e.currentTarget)
                  await send(group, 'refine', {
                    goal: form.get('goal'),
                    test: form.get('test'),
                    interactive: form.has('interactive'),
                  })
                }}
              >
                <label>
                  Task prompt
                  <Textarea
                    aria-label="Task prompt"
                    name="goal"
                    required
                    maxLength={goalLimit}
                    defaultValue={goal.goal}
                  />
                </label>
                <label>
                  Acceptance check
                  <Input
                    aria-label="Acceptance check"
                    name="test"
                    required
                    maxLength={512}
                    defaultValue={goal.test}
                  />
                </label>
                <label>
                  <input type="checkbox" name="interactive" defaultChecked={goal.interactive} />{' '}
                  Requires interaction
                </label>
                <div className="row wrap">
                  <Button type="submit" disabled={pending}>
                    Save refinement
                  </Button>
                  <Button type="button" variant="outline" onClick={() => edit('')}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <div className="row wrap">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => send(group, idea.priority ? 'unprioritize' : 'prioritize')}
                  >
                    <Bookmark />
                    {!project && p.name + ' · '}
                    {idea.priority ? 'Remove priority' : 'Prioritize'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => edit(key)}>
                    <Pencil />
                    Refine
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => send(group, 'defer')}
                  >
                    Defer
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => send(group, 'dismiss')}
                  >
                    Dismiss
                  </Button>
                </div>
                <details>
                  <summary>Turn into a task</summary>
                  <div className="auto-stack mt-2">
                    <p>
                      Start a change in {p.name} with {connection} and its current project settings.
                      This uses the regular build budget. Slopworks will check the quoted source on
                      the latest commit before asking the builder.
                    </p>
                    <p>Editable · {p.repository ? 'Full repository' : permitted(p).join(', ')}</p>
                    <div>
                      <Button
                        disabled={pending}
                        onClick={() =>
                          send(group, 'promote', { connection, projectVersion: p.version ?? p.id })
                        }
                      >
                        Start change
                      </Button>
                    </div>
                  </div>
                </details>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
