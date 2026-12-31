import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Terminal,
  Repeat2,
  House,
  FolderGit2,
  Check,
  Plus,
  ChevronRight,
  Settings,
  Layers,
  Settings2,
  GitBranch,
  ChevronsUpDown,
  LoaderCircle,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react'
import { Button } from './components/ui/button'
import { ProjectEditor } from './ProjectEditor'
import { Repositories } from './Repositories'
import { ImportReview } from './ImportReview'
import { SubmitHelp, attachment } from './Handoff'
import {
  PairPhone,
  PhoneLink,
  PhonePreferences,
  PhoneSettings,
  PhoneGate,
  MacFeedLink,
} from './Phone'
import { TaskComposer, TaskBar, TaskThread, TaskList, useTaskPost } from './Tasks'
import { progress, reviewOrder } from './autopilot'
import { AutopilotPanel, PilotBar } from './AutopilotPanel'
import { ProjectDropdown } from './ProjectDropdown'
import { request } from './request'
import { useFeed } from './useFeed'
import { repoNames, busy, taskBusy, type Run, type Project } from './model'
import './projects.css'
import '@fontsource-variable/inter/index.css'
import './app.css'
import { revisionHistory } from './revisions'

import { Brand, Modal, ProjectIcon, labels, ago } from './shared'
import { ThemeSwitch } from './ThemeSwitch'
import { Feed } from './Feed'
import { Review } from './Review'
const pages = {
  'Review feed': House,
  Activity: Activity,
  Projects: FolderGit2,
}
type Page = keyof typeof pages
const ALL_PROJECTS = '*'
const projectKey = location.pathname.startsWith('/mac/')
  ? 'slopworks.mac.project'
  : 'slopworks.project'
function App() {
  const [error, setError] = useState('')
  const sendRevision = useTaskPost()
  const { state, refresh, pairing, offline, access } = useFeed()
  const [page, setPage] = useState<Page>('Review feed')
  const [reviewed, setReviewed] = useState(false)
  const [selected, select] = useState(() =>
    location.hash.startsWith('#task/') ? '' : location.hash.slice(1),
  )
  const [modal, setModal] = useState(() => {
    if (location.hash.startsWith('#task/')) return 'thread'
    try {
      if (sessionStorage.getItem('slopworks.paired')) {
        sessionStorage.removeItem('slopworks.paired')
        return 'settings'
      }
    } catch {
      /* storage unavailable */
    }
    return ''
  })
  const [threadId, setThreadId] = useState(() => location.hash.slice(6))
  const [parent, revise] = useState<Run>()
  const [target, setTarget] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const switcher = useRef<HTMLButtonElement>(null)
  const [preferredProject, setProject] = useState(() => {
    try {
      return sessionStorage.getItem(projectKey) ?? localStorage.getItem(projectKey) ?? ''
    } catch {
      return ''
    }
  })
  const projects = state?.projects ?? []
  const canShowAll = projects.length > 1 || !!state?.disconnected?.length
  const defaultProject = projects.length === 1 ? projects[0] : undefined
  const selectedProject =
    canShowAll && preferredProject === ALL_PROJECTS
      ? undefined
      : (projects.find((p) => p.id === preferredProject) ?? defaultProject)
  const project = selectedProject?.id
  const selection = project ?? (canShowAll ? ALL_PROJECTS : '')
  useEffect(() => {
    if (!state) return
    if (preferredProject !== selection) setProject(selection)
    try {
      sessionStorage.setItem(projectKey, selection)
      localStorage.setItem(projectKey, selection)
    } catch {
      /* storage unavailable */
    }
  }, [selection, preferredProject, !!state])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const onChange = () => {
      const task = location.hash.startsWith('#task/')
      select(task ? '' : location.hash.slice(1))
      setModal(task ? 'thread' : '')
      if (task) setThreadId(location.hash.slice(6))
      setPage('Review feed')
      setReviewed(false)
    }
    const onMessage = (e: MessageEvent) => {
      if (/^(task\/)?[\da-f-]{36}$/.test(e.data?.open)) {
        history.replaceState(null, '', '#' + e.data.open)
        onChange()
        void refresh().catch(() => {})
      }
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    window.addEventListener('hashchange', onChange)
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onMessage)
      window.removeEventListener('hashchange', onChange)
    }
  }, [])
  useEffect(() => {
    if (!selected || !state) return
    const target = state.runs.find((r) => r.id === selected)
    if (target && project && project !== target.project)
      setProject(projects.some((p) => p.id === target.project) ? target.project : ALL_PROJECTS)
  }, [selected, state, project])
  useEffect(() => {
    document.title = 'Slopworks · ' + page
  }, [page])
  if (pairing) return <PairPhone />
  if (access && !state) return <PhoneGate access={access} />
  if (!state)
    return (
      <p className="initial">
        {offline ? 'Cannot reach Slopworks. Reconnecting…' : 'Loading reviews…'}
      </p>
    )
  const { runs } = state
  const remote = state.access === 'phone'
  const direct = !!state.agents?.length && projects.length > 0
  const tasks = (state.tasks ?? [])
    .filter((t) => !project || t.project === project)
    .sort((a, b) => b.updated - a.updated)
  const pending = tasks.filter((t) => t.status === 'question' || t.status === 'working')
  const questions = tasks.filter((t) => t.status === 'question')
  const thread = state.tasks?.find((t) => t.id === threadId)
  const all = [...projects, ...(state.disconnected ?? [])]
  const choose = (id: string) => all.find((p) => p.id === id)!
  const scoped = runs.filter((r) => !project || r.project === project)
  const open = runs.filter((r) => r.status === 'review')
  const pendingCount = (id: string) => open.filter((r) => r.project === id).length
  const settingsLocked = (p: Project) =>
    runs.some((r) => r.project === p.id && busy(r)) ||
    !!state.tasks?.some((t) => t.project === p.id && taskBusy(t))
  const projectLabel = (p: Project) =>
    projects.some((x) => x !== p && x.name === p.name) ? p.name + ' · ' + p.path : p.name
  const activeLabel = selectedProject
    ? projectLabel(selectedProject)
    : canShowAll
      ? 'All projects'
      : 'Select project'
  const active = scoped.filter(busy)
  const current = runs.find((r) => r.id === selected)
  const shown =
    selected && !current
      ? []
      : current
        ? current.checks?.length &&
          !busy(current) &&
          !['failed', 'cancelled'].includes(current.status)
          ? [current]
          : []
        : reviewed
          ? scoped.filter((r) => ['approved', 'rejected'].includes(r.status))
          : reviewOrder(scoped.filter((r) => r.status === 'review'))
  const edit = projects.find((p) => p.id === target)
  function close() {
    if (location.hash.startsWith('#task/'))
      history.replaceState(null, '', location.pathname + (selected ? '#' + selected : ''))
    setModal('')
    revise(undefined)
    setError('')
  }
  function go(next: Page, id = '') {
    select(id)
    history.replaceState(null, '', location.pathname + (id ? '#' + id : ''))
    setPage(next)
    setReviewed(false)
    close()
    window.scrollTo(0, 0)
  }
  function switchTo(id: string) {
    setProject(id)
    go('Review feed')
  }
  function settings(id: string) {
    setTarget(id)
    setModal('edit')
  }
  function manage(id: string) {
    setTarget(id)
    setModal('repositories')
  }
  function showTask(id: string) {
    setThreadId(id)
    setModal('thread')
    history.replaceState(null, '', '#task/' + id)
  }
  async function started(id: string) {
    // The Mac has already accepted the task even if the refresh times out.
    await refresh().catch(() => {})
    showTask(id)
  }
  function start(run?: Run) {
    if (remote) {
      setError('Use the Mac to import a revision or manage repositories.')
      return
    }
    revise(run)
    setModal(projects.length ? 'import' : 'connect')
  }
  const showCommand = !!projects.length && !state.cloud && !remote
  const pilots =
    state.autopilots
      ?.filter((a) => !project || a.project === project)
      .map((a) => progress(state, a)) ?? []
  const ongoing = pilots.filter((p) => !p.reason)
  const selectedPilot = state.autopilots?.find((a) => a.id === target)
  function showPilot(id?: string) {
    setTarget(id ?? ongoing[0]?.id ?? pilots[0]?.id ?? '')
    setModal('autopilot')
  }
  const stopPilot = (id: string) =>
    send('autopilot', { action: 'stop', id }, 'Autopilot stopped. Reviews kept.')
  const submitLabel = direct
    ? 'New task'
    : remote
      ? 'Settings'
      : !projects.length
        ? 'Connect project'
        : showCommand
          ? 'Agent setup'
          : 'Import change'
  const SubmitIcon = direct ? Plus : remote ? Settings : showCommand ? Terminal : Plus
  const submit = () =>
    direct
      ? setModal('new-task')
      : remote
        ? setModal('settings')
        : showCommand
          ? setModal('submit')
          : start()
  async function saved(p: Project) {
    await refresh()
    setProject(p.id)
    go('Projects')
    setNotice('Project saved')
  }
  async function send(path: string, body: object, message: string) {
    if (sending) return false
    setSending(true)
    setError('')
    try {
      await request(path, body)
      await refresh()
      setNotice(message)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="shell">
      <aside>
        <Brand />
        <ProjectDropdown
          button={switcher}
          label={activeLabel}
          trigger={
            <>
              {selectedProject ? (
                <ProjectIcon project={selectedProject} />
              ) : canShowAll ? (
                <span className="project-icon all-projects">
                  <Layers />
                </span>
              ) : (
                <FolderGit2 size={18} />
              )}
              <span>{activeLabel}</span>
              <ChevronsUpDown size={16} />
            </>
          }
        >
          {canShowAll && (
            <button
              aria-label="All projects"
              aria-pressed={!project}
              onClick={() => switchTo(ALL_PROJECTS)}
            >
              <span className="project-icon all-projects">
                <Layers />
              </span>
              <strong>All projects</strong>
              <span>{open.length}</span>
              {!project && <Check size={16} />}
            </button>
          )}
          {projects.map((p) => (
            <button
              key={p.id}
              aria-label={projectLabel(p)}
              aria-pressed={p.id === project}
              onClick={() => switchTo(p.id)}
            >
              <ProjectIcon project={p} />
              <strong>{projectLabel(p)}</strong>
              <span>{pendingCount(p.id)}</span>
              {project === p.id && <Check size={16} />}
            </button>
          ))}
          {!remote && (
            <div className="row wrap">
              {selectedProject && (
                <Button
                  variant="outline"
                  onClick={() => settings(selectedProject.id)}
                  disabled={settingsLocked(selectedProject)}
                >
                  <Settings2 />
                  Project settings
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setModal('')
                  go('Projects')
                }}
              >
                <Settings2 /> Manage projects
              </Button>
              <Button onClick={() => setModal('connect')}>
                <Plus />
                Connect project
              </Button>
            </div>
          )}
        </ProjectDropdown>
        <nav>
          {(Object.keys(pages) as Page[]).map((name) => {
            const Icon = pages[name]
            return (
              <button
                key={name}
                aria-current={page === name ? 'page' : undefined}
                onClick={() => go(name)}
              >
                <Icon fill={name === 'Review feed' && page === name ? 'currentColor' : 'none'} />
                {name}
                {name === 'Activity' && questions.length > 0 && (
                  <span className="count">{questions.length}</span>
                )}
                {name === 'Review feed' && (
                  <span className="count">{project ? pendingCount(project) : open.length}</span>
                )}
              </button>
            )
          })}
          <button className="mobile-settings" onClick={() => setModal('settings')}>
            <Settings />
            Settings
          </button>
        </nav>
        <button className="create" aria-label={submitLabel} onClick={submit}>
          <SubmitIcon />
          <span>{submitLabel}</span>
        </button>
        {direct && showCommand && (
          <button className="task-settings" onClick={() => setModal('submit')}>
            <Terminal />
            Agent setup
          </button>
        )}
        {showCommand && !direct && (
          <button className="pilot-launch" onClick={() => showPilot()}>
            <Repeat2 /> Autopilot {ongoing.length > 0 && <span className="dot" />}
          </button>
        )}
        <button className="settings-button" onClick={() => setModal('settings')}>
          <Settings />
          <span>Settings</span>
        </button>
        <div className="local">
          <span className="dot" />
          {state.cloud ? 'GitHub releases' : remote ? 'Connected to Mac' : 'Local releases'}
        </div>
      </aside>
      <main className={page === 'Review feed' ? 'feed' : ''}>
        {page === 'Review feed' ? (
          <>
            <div className="feed-heading">
              {selected ? (
                <button className="plain back" onClick={() => go('Activity')}>
                  <ArrowLeft /> Activity
                </button>
              ) : (
                <>
                  <h1 className="sr-only">Review feed</h1>
                  <div className="feed-tabs">
                    <button aria-pressed={!reviewed} onClick={() => setReviewed(false)}>
                      For review
                    </button>
                    <button aria-pressed={reviewed} onClick={() => setReviewed(true)}>
                      Reviewed
                    </button>
                  </div>
                </>
              )}
            </div>
            {!reviewed && !selected && (!!ongoing.length || !!pending.length) && (
              <div className="pilot-bars">
                {pending
                  .filter(
                    (t) => t.status === 'question' || !ongoing.some((p) => p.id === t.autopilot),
                  )
                  .map((t) => (
                    <TaskBar
                      key={t.id}
                      task={t}
                      open={() => showTask(t.id)}
                      stop={() => send('tasks/' + t.id, { action: 'stop' }, 'Task stopped')}
                      disabled={sending}
                    />
                  ))}
                {ongoing
                  .filter((p) => !questions.some((t) => t.autopilot === p.id))
                  .map((p) => (
                    <PilotBar
                      key={p.id}
                      p={p}
                      project={choose(p.project).name}
                      disabled={sending}
                      open={() => {
                        const task = tasks.find((t) => t.autopilot === p.id)
                        if (task) showTask(task.id)
                        else showPilot(p.id)
                      }}
                      stop={() => stopPilot(p.id)}
                    />
                  ))}
              </div>
            )}
            {!reviewed &&
              (current ? [current].filter(busy) : selected ? [] : active).map((r) => (
                <section className="card between running" key={r.id}>
                  <LoaderCircle className="spin" />
                  <div>
                    <strong>
                      {r.status === 'queued' && state.updating
                        ? 'Queued · Slopworks is updating'
                        : labels[r.status] + ' · ' + choose(r.project)?.name}
                    </strong>
                    <p>{r.goal}</p>
                  </div>
                  {r.status !== 'publishing' && (
                    <Button
                      variant="outline"
                      disabled={sending}
                      onClick={() =>
                        send('runs/' + r.id, { action: 'cancel' }, 'Verification stopped')
                      }
                    >
                      Stop
                    </Button>
                  )}
                </section>
              ))}
            {selected && !current && (
              <section className="card">
                <strong>Review unavailable</strong>
                <p>Check that you opened the right Slopworks server.</p>
              </section>
            )}
            {current?.status === 'cancelled' && (
              <section className="card">
                <strong>Verification stopped</strong>
                <p>{current.goal}</p>
              </section>
            )}
            {(current ? [current] : !reviewed && !selected ? scoped.slice(0, 1) : [])
              .filter((r) => r.status === 'failed' || (r.status === 'review' && r.error))
              .map((r) => (
                <section className="card warn" key={r.id}>
                  <strong>
                    {r.status === 'review' ? 'Release interrupted' : 'Verification failed'} ·{' '}
                    {r.goal}
                  </strong>
                  <p>{r.error}</p>
                  <Button variant="outline" onClick={() => go('Activity')}>
                    Activity
                  </Button>
                </section>
              ))}
            {shown.length ? (
              <Feed key={selection + reviewed + selected}>
                {shown.map((r) => (
                  <Review
                    key={r.id}
                    initial={r}
                    history={revisionHistory(r, runs)}
                    state={state}
                    project={choose(r.project)}
                    locked={sending}
                    revise={start}
                    conversation={showTask}
                    act={async (run, action, reason, region, moment, saveCheck, agent) => {
                      if (agent && reason) {
                        if (sending) return false
                        setSending(true)
                        try {
                          const image =
                            region || moment
                              ? await attachment({
                                  ...run,
                                  changeRequest: { text: reason, region, moment },
                                })
                              : undefined
                          const { id } = await sendRevision({
                            project: run.project,
                            agent,
                            review: run.id,
                            text: reason,
                            region,
                            moment,
                            image,
                          })
                          await started(id)
                          return true
                        } catch (e) {
                          setError((e as Error).message)
                          return false
                        } finally {
                          setSending(false)
                        }
                      }
                      const ok = await send(
                        'runs/' + run.id,
                        { action, reason, region, moment, saveCheck },
                        action === 'approve'
                          ? state.cloud
                            ? 'Publication started'
                            : 'Merged locally'
                          : action === 'reject'
                            ? 'Change rejected'
                            : 'Feedback saved',
                      )
                      if (ok && action !== 'feedback' && current) go('Review feed')
                      return ok
                    }}
                  />
                ))}
              </Feed>
            ) : !reviewed && !selected && !active.length && pending.length ? (
              <section className="empty">
                <h2>
                  {pending[0].status === 'question' ? 'Your reply is needed' : 'Task in progress'}
                </h2>
                <p>
                  {pending[0].status === 'question'
                    ? pending[0].messages.at(-1)?.text
                    : pending[0].title}
                </p>
                <Button onClick={() => showTask(pending[0].id)}>Open conversation</Button>
              </section>
            ) : !reviewed && !selected && !active.length && ongoing.length ? (
              <section className="empty">
                <Repeat2 />
                <h2>Waiting for the next change</h2>
                <p>Keep your coding agent running. Its next submission will appear here.</p>
                <Button variant="outline" onClick={() => showPilot()}>
                  View Autopilot
                </Button>
              </section>
            ) : !reviewed && !selected && !active.length && direct ? (
              <section className="task-home">
                <h2>All caught up</h2>
                <TaskComposer key={selection} state={state} project={project} started={started} />
              </section>
            ) : (
              (!active.length || reviewed) &&
              !selected && (
                <section className="empty">
                  <CheckCircle2 className="green" />
                  <h2>
                    {reviewed
                      ? 'No decisions yet'
                      : projects.length
                        ? 'All caught up'
                        : remote
                          ? 'No projects connected'
                          : 'Connect your first project'}
                  </h2>
                  <p>
                    {reviewed ? (
                      'Approved and rejected changes will appear here.'
                    ) : remote ? (
                      projects.length ? (
                        'Install Codex or Claude Code on the Mac to start a task.'
                      ) : (
                        'Connect your first project on the Mac.'
                      )
                    ) : showCommand ? (
                      <>
                        New reviews appear here when your agent runs <code>slopworks push</code>.
                      </>
                    ) : (
                      'Bring a finished branch or commit here to compare it before release.'
                    )}
                  </p>
                  <Button onClick={submit}>
                    <SubmitIcon />
                    {submitLabel}
                  </Button>
                </section>
              )
            )}
          </>
        ) : (
          <>
            <div className="between heading">
              <h1>{page}</h1>
              {!remote && page === 'Projects' && (
                <Button onClick={() => setModal('connect')}>
                  <Plus />
                  Connect project
                </Button>
              )}
            </div>
            {page === 'Activity' && tasks.length > 0 && (
              <TaskList items={tasks} state={state} open={showTask} />
            )}
            {page === 'Activity' ? (
              <div className="list card">
                {!scoped.length && <p>No reviews yet.</p>}
                {scoped.map((r) => (
                  <div key={r.id} className="between release-row">
                    <div>
                      <p>
                        {choose(r.project)?.name} · {r.branch} · v{r.revision} · {ago(r.time)}
                      </p>
                      <strong>{r.goal}</strong>
                      {(r.error || r.reason || r.changeRequest || r.answer) && (
                        <p className="quote">
                          {r.error || r.reason || r.changeRequest?.text || r.answer}
                        </p>
                      )}
                    </div>
                    <div className="row wrap">
                      <span>
                        {r.changeRequest && r.status === 'review'
                          ? 'Changes requested'
                          : labels[r.status]}
                      </span>
                      {!!r.checks?.length && r.status !== 'failed' && (
                        <Button variant="outline" onClick={() => go('Review feed', r.id)}>
                          View change
                        </Button>
                      )}
                      {!remote &&
                        r.imported &&
                        ['failed', 'cancelled'].includes(r.status) &&
                        !choose(r.project)?.disconnected && (
                          <Button
                            variant="outline"
                            onClick={() => {
                              setProject(r.project)
                              start(runs.find((x) => x.id === r.parent && x.status === 'review'))
                            }}
                          >
                            Import again
                          </Button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="project-index">
                {!projects.length && <p>Connect a repository to create your first project.</p>}
                {projects.map((p) => (
                  <section className="project-line" key={p.id}>
                    <button className="project-overview" onClick={() => switchTo(p.id)}>
                      <ProjectIcon project={p} />
                      <span className="project-label">
                        <strong>{projectLabel(p)}</strong>
                        <span>
                          {pendingCount(p.id)
                            ? pendingCount(p.id) + ' awaiting review'
                            : 'All caught up'}{' '}
                          · {p.github?.branch ?? p.releaseBranch ?? p.path}
                        </span>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                    {!remote && (
                      <div className="project-tools">
                        <button
                          title="Manage repositories"
                          disabled={settingsLocked(p) || !!pendingCount(p.id)}
                          onClick={() => manage(p.id)}
                        >
                          <GitBranch size={15} />
                          {repoNames(p).length} {p.linked?.length ? 'repositories' : 'repository'}
                        </button>
                        <button disabled={settingsLocked(p)} onClick={() => settings(p.id)}>
                          <Settings2 size={15} />
                          Edit settings
                        </button>
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}
          </>
        )}
        {offline && (
          <div role="status" className="toast">
            {access === 'offline' ? 'Mac offline. Reconnecting…' : 'Reconnecting to Slopworks…'}
          </div>
        )}
        {!offline && notice && (
          <div role="status" className="toast">
            {notice}
          </div>
        )}
      </main>
      {modal === 'phone' && state.access === 'local' && <PhoneSettings close={close} />}
      {modal === 'thread' &&
        (thread ? (
          <TaskThread
            key={thread.id}
            task={thread}
            state={state}
            close={close}
            refresh={refresh}
            review={(id) => go('Review feed', id)}
            pilot={showPilot}
          />
        ) : (
          <Modal title={offline ? 'Reconnecting…' : 'Task unavailable'} close={close}>
            <p>
              {offline
                ? 'Slopworks will load this conversation when you reconnect.'
                : 'Check that you opened the right Slopworks server.'}
            </p>
          </Modal>
        ))}
      {(modal === 'new-task' || modal === 'new-auto') && direct && (
        <Modal title="New task" close={close}>
          <TaskComposer
            state={state}
            project={project}
            started={started}
            autopilot={modal === 'new-auto'}
          />
        </Modal>
      )}
      {modal === 'settings' && (
        <Modal title="Settings" close={close}>
          <ThemeSwitch />
          {state.cloud && <MacFeedLink />}
          {state.access === 'local' && <PhoneLink onClick={() => setModal('phone')} />}
          {remote && <PhonePreferences email={state.emailLogin} />}
          {state.access === 'local' && showCommand && (
            <button className="pilot-option" onClick={() => setModal('submit')}>
              <Terminal />
              <span>
                <strong>Agent setup</strong>
                <small>Terminal mode and automatic handoff</small>
              </span>
              <ChevronRight />
            </button>
          )}
          <p>
            {state.cloud
              ? 'Approvals publish to GitHub.'
              : 'Approvals fast-forward your local checkout. Nothing is pushed.'}
          </p>
        </Modal>
      )}
      {modal === 'submit' && (
        <SubmitHelp
          state={state}
          project={project}
          refresh={refresh}
          close={close}
          manual={() => start()}
          autopilot={() => showPilot()}
        />
      )}
      {modal === 'autopilot' && (
        <AutopilotPanel
          state={state}
          project={project}
          session={selectedPilot && progress(state, selectedPilot)}
          close={close}
          disabled={sending}
          stop={stopPilot}
          view={(id) => go('Review feed', id)}
          setup={() => (direct ? setModal('new-auto') : setTarget(''))}
        />
      )}
      {modal === 'import' && (
        <ImportReview
          projects={projects}
          initial={selectedProject}
          parent={parent}
          close={close}
          done={async (id, run) => {
            await refresh()
            setProject(id)
            go('Review feed', run)
            setNotice('Review imported')
          }}
        />
      )}
      {edit && (modal === 'repositories' || (modal === 'edit' && !!edit.linked?.length)) && (
        <Repositories
          state={state}
          project={edit}
          close={close}
          refresh={refresh}
          settings={modal === 'edit'}
        />
      )}
      {(modal === 'connect' || (modal === 'edit' && edit && !edit.linked?.length)) && (
        <ProjectEditor
          key={modal + target}
          state={state}
          close={close}
          project={modal === 'edit' ? edit : undefined}
          manage={
            modal === 'edit' && edit && !pendingCount(edit.id) ? () => manage(edit.id) : undefined
          }
          saved={saved}
          disconnect={modal === 'edit' ? () => setModal('disconnect') : undefined}
        />
      )}
      {modal === 'disconnect' && edit && (
        <Modal title="Disconnect project?" close={close}>
          <p>
            Disconnect {edit.name} and keep its review history. This leaves the repository
            unchanged.
          </p>
          <div className="end">
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={sending}
              onClick={async () => {
                if (await send('projects/' + edit.id + '/disconnect', {}, 'Project disconnected'))
                  go('Projects')
              }}
            >
              Disconnect
            </Button>
          </div>
        </Modal>
      )}
      {error && (
        <Modal title="Could not complete the request" close={() => setError('')}>
          <p role="alert">{error}</p>
          <Button onClick={() => setError('')}>Close</Button>
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
