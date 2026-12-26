import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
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
  House,
  Settings,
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
import './app.css'
import { revisionHistory } from './revisions'

import { Modal, ProjectIcon, labels, ago } from './shared'
import { ThemeSwitch } from './ThemeSwitch'
import { Feed } from './Feed'
import { Review } from './Review'
const pages = {
  'Review feed': House,
  Activity: Activity,
  Projects: FolderGit2,
  Agents: Bot,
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
  const [actionsBelow, setActionsBelow] = useState(() => {
    try {
      return (
        (localStorage.getItem('slopworks.actions') ?? localStorage.getItem('frame.actions')) ===
        'below'
      )
    } catch {
      return false
    }
  })
  const [reviewed, setReviewed] = useState(false)
  const [selected, setSelected] = useState('')
  const [project, setProject] = useState('')
  const [target, setTarget] = useState('')
  const [modal, setModal] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const version = useRef(0)
  const tag = useRef<string | null>(null)
  async function refresh() {
    const id = ++version.current
    const response = await fetch('/api/state', {
      headers: tag.current ? { 'If-None-Match': tag.current } : {},
    })
    if (response.status === 304) return
    if (!response.ok) throw new Error('Unable to load reviews.')
    const value = await response.json()
    if (id === version.current) {
      tag.current = response.headers.get('etag')
      setState(value)
    }
  }
  useEffect(() => {
    const poll = () =>
      refresh().catch(() =>
        setError('Cannot reach Slopworks. Check your connection or refresh to sign in.'),
      )
    const visiblePoll = () => {
      if (!document.hidden) void poll()
    }
    poll()
    const interval = setInterval(visiblePoll, 2300)
    document.addEventListener('visibilitychange', visiblePoll)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', visiblePoll)
    }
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
  if (!state) return <p className="initial">{error || 'Opening Slopworks…'}</p>
  const { projects, runs, cloud, preview } = state
  const agent = preview ? 'Sample agent' : (state.agent ?? 'Coding agent')
  const active = runs.find(busy)
  const reviews = runs.filter((r) => r.status === 'review' && r.id !== active?.parent)
  const available = projects.filter((p) => !reviews.some((r) => r.project === p.id))
  const choose = (id: string) => projects.find((p) => p.id === id)!
  const current = selected ? runs.find((r) => r.id === selected) : undefined
  const decisions = runs.filter((r) => r.status === 'approved' || r.status === 'rejected')
  const shown = current
    ? [current]
    : (reviewed ? decisions : reviews).filter((r) => !project || r.project === project)
  function showReviewed(value: boolean) {
    setReviewed(value)
    window.scrollTo(0, 0)
  }
  const go = (dest: Page, id = '') => {
    setPage(dest)
    showReviewed(false)
    setSelected('')
    setProject(id)
    setError('')
  }
  function newGoal() {
    setTarget(project || available[0]?.id || projects[0]?.id || '')
    setModal(projects.length ? 'new' : 'connect')
  }
  const selectedProject = projects.find((p) => p.id === project)
  const actionable = available.find((p) => p.id === target)
  function review(r: Run) {
    return (
      <Review
        key={r.id}
        initial={r}
        history={revisionHistory(r, runs)}
        project={choose(r.project)}
        preview={preview}
        agent={agent}
        locked={sending || !!active}
        act={async (candidate, action, reason, region, moment) => {
          const ok = await send(
            'runs/' + candidate.id,
            { action, reason, region, moment },
            action === 'approve'
              ? cloud
                ? 'Approval recorded. Checking the remote branch.'
                : 'Merged locally into ' + candidate.branch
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
        <nav>
          {(Object.keys(pages) as Page[]).map((name) => {
            const Icon = pages[name]
            return (
              <button
                key={name}
                aria-current={page === name && !project ? 'page' : undefined}
                onClick={() => go(name)}
              >
                <Icon
                  fill={
                    name === 'Review feed' && page === name && !project ? 'currentColor' : 'none'
                  }
                />
                {name}
                {name === 'Review feed' && <span className="count">{reviews.length}</span>}
              </button>
            )
          })}
        </nav>
        <button className="create" aria-label="New objective" disabled={!!active} onClick={newGoal}>
          <Plus />
          <span>New objective</span>
        </button>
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
        <button
          className="settings-button"
          aria-label="Settings"
          aria-haspopup="dialog"
          onClick={() => setModal('settings')}
        >
          <Settings />
          <span>Settings</span>
        </button>
        <div className="local">
          <span className="dot" />
          {preview ? 'Cloud preview' : cloud ? 'Cloud runner' : 'Local runner'}{' '}
          <span>{active ? 'Busy' : cloud ? 'Idle' : 'Online'}</span>
        </div>
      </aside>
      <main
        data-actions={actionsBelow ? 'below' : 'beside'}
        className={page === 'Review feed' ? 'feed' : ''}
      >
        {page === 'Review feed' ? (
          <div className="feed-heading">
            {current ? (
              <button className="plain back" onClick={() => go('Activity')}>
                <ArrowLeft /> Activity
              </button>
            ) : (
              <>
                <h1 className="sr-only">Review feed</h1>
                {selectedProject && (
                  <button className="project-filter" onClick={() => go('Review feed')}>
                    <span className="truncate">{selectedProject.name}</span>
                    <X />
                  </button>
                )}
                <div className="feed-tabs">
                  <button aria-pressed={!reviewed} onClick={() => showReviewed(false)}>
                    For review
                  </button>
                  <button aria-pressed={reviewed} onClick={() => showReviewed(true)}>
                    Reviewed
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="between heading">
            <h1>{page}</h1>
            {page === 'Projects' && (
              <Button onClick={() => setModal('connect')}>
                <Plus />
                Connect project
              </Button>
            )}
          </div>
        )}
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
        {page === 'Review feed' && (
          <>
            {active && !reviewed && (
              <section className="card between running">
                <LoaderCircle className="spin" />
                <div>
                  <strong>
                    {labels[active.status]} · {choose(active.project).name}
                  </strong>
                  <p>{active.goal}</p>
                </div>
                {active.status !== 'publishing' && (
                  <Button
                    variant="outline"
                    onClick={() => send('runs/' + active.id, { action: 'cancel' }, 'Stopping run')}
                  >
                    <Square />
                    Stop
                  </Button>
                )}
              </section>
            )}
            {(latest?.status === 'failed' || (latest?.status === 'review' && latest.error)) &&
              !current &&
              !reviewed && (
                <section className="card warn">
                  <div className="row">
                    <TriangleAlert />
                    {latest.status === 'review' ? 'Publication unconfirmed' : 'Last run failed'}
                  </div>
                  <p>{latest.error}</p>
                </section>
              )}
            {shown.length > 0 && <Feed>{shown.map(review)}</Feed>}
            {(!active || reviewed) && !shown.length && (
              <section className="card empty">
                <Inbox />
                <h2>
                  {!projects.length
                    ? 'Connect your first project'
                    : reviewed
                      ? 'No decisions yet'
                      : 'All caught up'}
                </h2>
                <p>
                  {!projects.length
                    ? 'Add a repository with a Slopworks project file to start building.'
                    : reviewed
                      ? 'Changes you approve or reject will appear here.'
                      : 'Your next verified change will appear here.'}
                </p>
                {!projects.length ? (
                  <Button onClick={() => setModal('connect')}>
                    <Plus /> Connect project
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => go('Activity')}>
                    <History />
                    View activity
                  </Button>
                )}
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
                <Button variant="outline" onClick={() => go('Review feed', p.id)}>
                  Open feed
                  <ArrowUpRight />
                </Button>
              </div>
              <p>{p.github ? p.path + ' · ' + p.github.branch : p.path}</p>
              <dl>
                <dt>Runner</dt>
                <dd>
                  {p.runner?.kind === 'cli'
                    ? 'CLI'
                    : p.runner?.kind === 'game'
                      ? 'Game · seed ' + p.runner.seed
                      : p.runner
                        ? 'Browser app'
                        : 'Static site'}
                </dd>
                <dt>Entry</dt>
                <dd>{p.entry}</dd>
                {p.runner?.setup && (
                  <>
                    <dt>Setup</dt>
                    <dd>
                      <code>{p.runner.setup.join(' ')}</code>
                    </dd>
                  </>
                )}
                {p.runner?.check && (
                  <>
                    <dt>Check</dt>
                    <dd>
                      <code>{p.runner.check.join(' ')}</code>
                    </dd>
                  </>
                )}
                {p.runner && (
                  <>
                    <dt>Scenario</dt>
                    <dd>
                      {p.runner.kind === 'cli' ? (
                        <code>{p.runner.command.join(' ')}</code>
                      ) : (
                        <details>
                          <summary>{p.runner.steps.length} steps</summary>
                          <ol>
                            {p.runner.steps.map((step, i) => (
                              <li key={i}>
                                {Object.entries(step)
                                  .map(([k, v]) => (k === 'role' ? v : k + ' ' + v))
                                  .join(' · ')}
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}
                    </dd>
                  </>
                )}
                <dt>Editable files</dt>
                <dd>{p.editable.join(', ')}</dd>
                {!!p.visible.length && (
                  <>
                    <dt>Required elements</dt>
                    <dd>{p.visible.join(', ')}</dd>
                  </>
                )}
              </dl>
              <div className="between wrap">
                <p>
                  Configured in <code>{p.configPath ?? '.frame/project.yaml'}</code> on this
                  project's branch.
                </p>
                <Button
                  variant="outline"
                  disabled={sending || !!active}
                  onClick={() =>
                    send('projects/' + p.id + '/reload', {}, 'Project settings reloaded')
                  }
                >
                  Reload settings
                </Button>
              </div>
            </section>
          ))}
        {page === 'Agents' && (
          <section className="card project">
            <h2 className="row">
              <Bot />
              {agent}
            </h2>
            <p>
              {preview
                ? 'Local cloud preview. Uses scripted edits and a disposable Git repository.'
                : cloud
                  ? 'One isolated GitHub Actions job at a time. The builder reads the repository. A separate job can publish your approved commit.'
                  : 'One local builder at a time. Configure the agent when starting the server.'}{' '}
              Only editable files are supplied as source.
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
                <Input
                  type="number"
                  name="timeout"
                  defaultValue={state.timeout}
                  min="1"
                  max="30"
                  required
                />
              </label>
              <div className="row">
                <Button type="submit" variant="outline" disabled={sending}>
                  Save settings
                </Button>
              </div>
            </form>
            <hr />
            <h2 className="row">
              <ImageIcon />
              Evidence and checks
            </h2>
            <p>
              Compares committed versions. Static sites get screenshots. CLI, browser and game
              runners also capture recordings of the configured scenario.
            </p>
            <div className="row">
              <Monitor />
              1280 × 580 <Smartphone />
              390 × 844
            </div>
          </section>
        )}
      </main>
      {modal === 'settings' && (
        <Modal title="Settings" close={() => setModal('')}>
          <ThemeSwitch />
          <div className="grid gap-5 max-[741px]:hidden">
            <hr />
            <label className="gap-2 font-medium">
              Review actions on desktop
              <NativeSelect
                value={actionsBelow ? 'below' : 'beside'}
                onChange={(e) => {
                  setActionsBelow(e.target.value === 'below')
                  try {
                    localStorage.setItem('slopworks.actions', e.target.value)
                  } catch {
                    // The layout still works for this session when storage is disabled.
                  }
                }}
              >
                <option value="beside">Beside the preview</option>
                <option value="below">Below the preview</option>
              </NativeSelect>
            </label>
          </div>
        </Modal>
      )}
      {modal === 'connect' && (
        <Modal title="Connect a project" close={() => setModal('')}>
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
              {cloud
                ? 'Choose an allowed GitHub repository. Its default branch must include a committed'
                : 'Choose a trusted, clean local Git repository with a committed'}{' '}
              <code>.slopworks/project.yaml</code>. Static sites, CLI tools, browser apps and games
              use the same file. Review any commands in the file before connecting.
            </p>
            <pre>
              {
                'name: Portfolio\nentry: index.html\neditable: [index.html, style.css]\nvisible: [h1]'
              }
            </pre>
            <label>
              {cloud ? 'GitHub repository' : 'Repository path'}
              <Input
                required
                autoFocus
                name="path"
                placeholder={cloud ? 'owner/repository' : '/Users/you/dev/portfolio'}
              />
            </label>
            <div className="end">
              <Button type="submit" disabled={sending}>
                Connect project
              </Button>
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
              <NativeSelect value={target} onChange={(e) => setTarget(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {actionable ? (
              <>
                <label>
                  What should change?
                  <Textarea
                    name="goal"
                    autoFocus
                    required
                    maxLength={1200}
                    placeholder="Make the primary action easier to find…"
                  />
                </label>
                <label>
                  {actionable.runner?.kind === 'cli'
                    ? 'Required terminal output (optional)'
                    : 'Required visible text (optional)'}
                  <Input name="criteria" maxLength={120} placeholder="Exact phrase to check" />
                </label>
                <p>
                  {preview ? (
                    'This preview applies a scripted edit to the sample repository.'
                  ) : (
                    <>
                      {agent} receives {actionable.editable.join(', ')}, the project configuration
                      and this objective. Time limit of {state.timeout} minutes. Provider charges
                      may apply.
                    </>
                  )}
                </p>
                {actionable.runner && (
                  <p>
                    Slopworks runs the configured {actionable.runner.kind} scenario on two temporary
                    copies, including the proposed code. Review commands in Projects.
                  </p>
                )}
                <div className="end">
                  <Button type="submit" disabled={sending}>
                    <Terminal />
                    {preview ? 'Run sample' : 'Start run'}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p>
                  This project already has a change waiting for your decision. Approve, redirect or
                  reject it first.
                </p>
                <div className="end">
                  <Button variant="outline" type="button" onClick={() => setModal('connect')}>
                    Connect another project
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setModal('')
                      go('Review feed', target)
                    }}
                  >
                    Review change
                  </Button>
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
