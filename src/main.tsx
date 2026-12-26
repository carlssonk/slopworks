import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  FolderGit2,
  History,
  Image as ImageIcon,
  Inbox,
  Monitor,
  Plus,
  SlidersHorizontal,
  Smartphone,
  Square,
  Terminal,
  X,
  LoaderCircle,
  TriangleAlert,
  Bot,
} from 'lucide-react'
import { busy, type Run, type State } from './model'
import '@fontsource-variable/inter/index.css'
import './style.css'

import { Modal, ProjectIcon, labels, ago } from './shared'
import { Review } from './Review'
const pages = {
  'Review feed': Inbox,
  Activity: Activity,
  Projects: FolderGit2,
  Agents: SlidersHorizontal,
}
type Page = keyof typeof pages
async function request(path: string, body?: object) {
  const response = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
  if (!response.ok) throw new Error((await response.json()).error ?? 'Request failed.')
  return response.json()
}
function App() {
  const [state, setState] = useState<State>()
  const [page, setPage] = useState<Page>('Review feed')
  const [selected, setSelected] = useState('')
  const [project, setProject] = useState('')
  const [target, setTarget] = useState('')
  const [modal, setModal] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const version = useRef(0)
  async function refresh() {
    const id = ++version.current
    const value = await request('state')
    if (id === version.current) setState(value)
  }
  useEffect(() => {
    const poll = () =>
      refresh().catch(() => setError('Runner unreachable. Check that the local server is running.'))
    poll()
    const interval = setInterval(poll, 2300)
    return () => clearInterval(interval)
  }, [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(t)
  }, [notice])
  async function send(path: string, body: object, success: string) {
    setSending(true)
    setError('')
    try {
      await request(path, body)
      await refresh()
      setNotice(success)
      setModal('')
      return true
    } catch (e) {
      setError((e as Error).message)
      setModal('')
      return false
    } finally {
      setSending(false)
    }
  }
  if (!state) return <p className="initial">{error || 'Opening Frame…'}</p>
  const { projects, runs } = state
  const active = runs.find(busy)
  const reviews = runs.filter((r) => r.status === 'review' && r.id !== active?.parent)
  const available = projects.filter((p) => !reviews.some((r) => r.project === p.id))
  const choose = (id: string) => projects.find((p) => p.id === id)!
  const current = selected ? runs.find((r) => r.id === selected) : undefined
  const shown = current ? [current] : reviews.filter((r) => !project || r.project === project)
  const go = (dest: Page, id = '') => {
    setPage(dest)
    setSelected('')
    setProject(id)
    setError('')
  }
  function newGoal() {
    setTarget(project || available[0]?.id || projects[0]?.id || '')
    setModal('new')
  }
  const selectedProject = projects.find((p) => p.id === project)
  const actionable = available.find((p) => p.id === target)
  function review(r: Run) {
    return (
      <Review
        key={r.id}
        run={r}
        project={choose(r.project)}
        locked={sending || !!active}
        act={async (action, reason) => {
          const ok = await send(
            'runs/' + r.id,
            { action, reason },
            action === 'approve'
              ? 'Merged locally into ' + r.branch
              : action === 'reject'
                ? 'Change rejected'
                : 'Revision started',
          )
          if (ok) go('Review feed')
          return ok
        }}
      />
    )
  }
  const latest = runs[0]
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <svg viewBox="0 0 34 34" fill="none" aria-hidden="true">
            <rect width="34" height="34" rx="10" fill="currentColor" />
            <path
              d="M8 21V9h12M14 25h12V13"
              stroke="white"
              strokeWidth="3.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="17" cy="17" r="2.6" fill="white" />
          </svg>
          Frame
        </div>
        <nav>
          {(Object.keys(pages) as Page[]).map((name) => {
            const Icon = pages[name]
            return (
              <button
                key={name}
                aria-current={page === name && !project ? 'page' : undefined}
                onClick={() => go(name)}
              >
                <Icon />
                {name}
                {name === 'Review feed' && <span className="count">{reviews.length}</span>}
              </button>
            )
          })}
        </nav>
        <div className="sideprojects">
          <div className="between">
            <small>Projects</small>
            <button
              className="icon"
              aria-label="Connect project"
              onClick={() => setModal('connect')}
            >
              <Plus />
            </button>
          </div>
          {projects.map((p) => (
            <button
              className="sideproject"
              key={p.id}
              aria-current={p.id === project ? 'page' : undefined}
              onClick={() => go('Review feed', p.id)}
            >
              <ProjectIcon project={p} />
              {p.name}
              {reviews.some((r) => r.project === p.id) && <i />}
            </button>
          ))}
        </div>
        <div className="local">
          <span className="dot" />
          Local runner <span>{active ? 'Busy' : 'Online'}</span>
        </div>
      </aside>
      <main>
        <div className="between heading">
          <h1>{current ? 'Review' : selectedProject?.name || page}</h1>
          {page === 'Review feed' && (
            <button className="primary" disabled={!!active} onClick={newGoal}>
              <Plus />
              New objective
            </button>
          )}
          {page === 'Projects' && (
            <button className="primary" onClick={() => setModal('connect')}>
              <Plus />
              Connect project
            </button>
          )}
        </div>
        {error && (
          <div className="warn between" role="alert">
            {error}
            <button aria-label="Dismiss error" className="icon" onClick={() => setError('')}>
              <X />
            </button>
          </div>
        )}
        {notice && (
          <div className="toast row" role="status">
            <CircleCheck />
            {notice}
          </div>
        )}
        {current && (
          <button className="plain back" onClick={() => go('Activity')}>
            <ArrowLeft /> Activity
          </button>
        )}
        {page === 'Review feed' && (
          <>
            {active && (
              <section className="card between running">
                <LoaderCircle className="spin" />
                <div>
                  <strong>
                    {labels[active.status]} · {choose(active.project).name}
                  </strong>
                  <p>{active.goal}</p>
                </div>
                <button
                  onClick={() => send('runs/' + active.id, { action: 'cancel' }, 'Stopping run')}
                >
                  <Square />
                  Stop
                </button>
              </section>
            )}
            {latest?.status === 'failed' && !current && (
              <section className="card warn">
                <div className="row">
                  <TriangleAlert />
                  Last run failed
                </div>
                <p>{latest.error}</p>
              </section>
            )}
            {shown.map(review)}
            {!active && !shown.length && (
              <section className="card empty">
                <Inbox />
                <h2>All caught up</h2>
                <p>Your next verified change will appear here.</p>
                <button onClick={() => go('Activity')}>
                  <History />
                  View activity
                </button>
              </section>
            )}
          </>
        )}
        {page === 'Activity' && (
          <section className="card list">
            {runs.map((r) => (
              <div key={r.id}>
                <div className="between">
                  <strong>{r.goal}</strong>
                  <span className="row">{labels[r.status]}</span>
                </div>
                <div className="between">
                  <p>
                    {choose(r.project).name} · {r.provider} · v{r.revision} · {ago(r.time)}
                  </p>
                  {r.checks && (
                    <button
                      className="plain"
                      onClick={() => {
                        go('Review feed')
                        setSelected(r.id)
                      }}
                    >
                      View change
                      <ChevronRight />
                    </button>
                  )}
                </div>
                {(r.error || r.reason || r.feedback) && (
                  <p className="quote">{r.error || r.reason || r.feedback}</p>
                )}
              </div>
            ))}
          </section>
        )}
        {page === 'Projects' &&
          projects.map((p) => (
            <section key={p.id} className="card project">
              <div className="between">
                <h2 className="row">
                  <ProjectIcon project={p} />
                  {p.name}
                </h2>
                <button onClick={() => go('Review feed', p.id)}>
                  Open feed
                  <ArrowUpRight />
                </button>
              </div>
              <p>{p.path}</p>
              <dl>
                <dt>Page</dt>
                <dd>{p.entry}</dd>
                <dt>Editable files</dt>
                <dd>{p.editable.join(', ')}</dd>
                <dt>Required elements</dt>
                <dd>{p.visible.join(', ')}</dd>
              </dl>
              <div className="between wrap">
                <p>
                  Configured in <code>.frame/project.yaml</code> on this project's branch.
                </p>
                <button
                  disabled={sending}
                  onClick={() =>
                    send('projects/' + p.id + '/reload', {}, 'Project settings reloaded')
                  }
                >
                  Reload settings
                </button>
              </div>
            </section>
          ))}
        {page === 'Agents' && (
          <section className="card project">
            <h2 className="row">
              <Bot />
              Codex
            </h2>
            <p>
              One local builder at a time. Uses the Codex CLI and your account. Only the files
              listed under Projects are supplied as source.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                await send(
                  'settings',
                  { timeout: Number(new FormData(e.currentTarget).get('timeout')) },
                  'Settings saved',
                )
              }}
            >
              <label>
                Time limit per run (minutes)
                <input
                  type="number"
                  name="timeout"
                  defaultValue={state.timeout}
                  min="1"
                  max="30"
                  required
                />
              </label>
              <div className="row">
                <button disabled={sending}>Save settings</button>
              </div>
            </form>
            <hr />
            <h2 className="row">
              <ImageIcon />
              Playwright verifier
            </h2>
            <p>
              Compares committed versions in Chromium. Requires visible project elements, no
              horizontal overflow and a change in at least one captured viewport.
            </p>
            <div className="row">
              <Monitor />
              1280 × 580 <Smartphone />
              390 × 844
            </div>
          </section>
        )}
      </main>
      {modal === 'connect' && (
        <Modal title="Connect a static site" close={() => setModal('')}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (
                await send(
                  'projects',
                  { path: new FormData(e.currentTarget).get('path') },
                  'Project connected',
                )
              )
                go('Projects')
            }}
          >
            <p>
              Choose a trusted, clean local Git repository with a committed{' '}
              <code>.frame/project.yaml</code>. Use paths relative to its root.
            </p>
            <pre>
              {
                'name: Portfolio\nentry: index.html\neditable: [index.html, style.css]\nvisible: [h1]'
              }
            </pre>
            <label>
              Repository path
              <input required autoFocus name="path" placeholder="/Users/you/dev/portfolio" />
            </label>
            <div className="end">
              <button className="primary" disabled={sending}>
                Connect project
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === 'new' && (
        <Modal title="New objective" close={() => setModal('')}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              if (
                await send(
                  'runs',
                  { project: target, goal: data.get('goal'), criteria: data.get('criteria') },
                  'Objective started',
                )
              )
                go('Review feed')
            }}
          >
            <label>
              Project
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {actionable ? (
              <>
                <label>
                  What should change?
                  <textarea
                    name="goal"
                    autoFocus
                    required
                    maxLength={1200}
                    placeholder="Make the primary action easier to find…"
                  />
                </label>
                <label>
                  Required visible text (optional)
                  <input name="criteria" maxLength={120} placeholder="Exact phrase to check" />
                </label>
                <p>
                  Codex receives {actionable.editable.join(', ')} and this objective. Uses your
                  local Codex account, with a {state.timeout} minute time limit.
                </p>
                <div className="end">
                  <button className="primary" disabled={sending}>
                    <Terminal />
                    Start with Codex
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  This project already has a change waiting for your decision. Approve, redirect or
                  reject it first.
                </p>
                <div className="end">
                  <button type="button" onClick={() => setModal('connect')}>
                    Connect another project
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setModal('')
                      go('Review feed', target)
                    }}
                  >
                    Review change
                  </button>
                </div>
              </>
            )}
          </form>
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
