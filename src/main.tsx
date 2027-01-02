import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ChevronDown,
  Search,
  MessageCircle,
  Repeat2,
  House,
  FolderGit2,
  Plus,
  ChevronRight,
  Settings,
  Settings2,
  GitBranch,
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
import { TaskComposer, TaskBar, TaskList, useTaskPost } from './Tasks'
import { progress, reviewOrder } from './autopilot'
import { AutopilotPanel, PilotBar } from './AutopilotPanel'
import { ProjectDropdown } from './ProjectDropdown'
import { request, useAction } from './request'
import { useFeed } from './useFeed'
import { repoNames, busy, taskBusy, type Run, type Project } from './model'
import './projects.css'
import '@fontsource-variable/inter/index.css'
import './app.css'
import { ChatWorkspace, useNarrowScreen } from './ChatWorkspace'
import './workspace.css'
import { revisionHistory } from './revisions'

import { Brand, Modal, ProjectIcon, labels, ago } from './shared'
import { ThemeSwitch } from './ThemeSwitch'
import { Feed } from './Feed'
import { Review } from './Review'
const pages = {
  'Review feed': House,
  Activity,
  Projects: FolderGit2,
}
type Page = keyof typeof pages
type Screen = Page | 'Home' | 'Reviewed' | { review: string } | { chat: string; auto?: boolean }
function currentScreen(): Screen {
  const id = location.hash.slice(1)
  if (id.startsWith('task/')) return { chat: id.slice('task/'.length) }
  return id ? { review: id } : 'Home'
}
const ALL_PROJECTS = '*'
const projectKey = location.pathname.startsWith('/mac/')
  ? 'slopworks.mac.project'
  : 'slopworks.project'
type Dialog =
  | { kind: '' | 'phone' | 'settings' | 'submit' | 'connect' }
  | { kind: 'import'; parent?: Run }
  | { kind: 'edit' | 'repositories' | 'disconnect' | 'autopilot'; id: string }

function resolveScreen(route: Screen, state: ReturnType<typeof useFeed>['state']) {
  const direct = !!state?.agents?.length && !!state.projects.length
  const chats = direct || !!state?.tasks?.length
  const screen: Exclude<Screen, 'Home'> =
    route === 'Home' ? (direct ? { chat: '' } : 'Review feed') : route
  const chat = typeof screen === 'object' && 'chat' in screen ? screen : undefined
  const thread = state?.tasks?.find((t) => t.id === chat?.chat)
  const reviewed = screen === 'Reviewed'
  const selected = typeof screen === 'object' && 'review' in screen ? screen.review : ''
  const page = typeof screen === 'object' || reviewed ? 'Review feed' : screen
  return { direct, chats, chat, thread, reviewed, selected, page }
}

function ChatHistory({
  tasks,
  state,
  open,
  current,
  history,
}: {
  tasks: import('./model').Task[]
  state: import('./model').State
  open: (id: string) => void
  current?: string
  history: () => void
}) {
  const [query, search] = useState('')
  const [expanded, expand] = useState(false)
  const title =
    tasks.find((t) => t.id === current)?.title ?? (current ? 'Current chat' : 'New chat')
  const term = query.trim().toLowerCase()
  const matches = tasks.filter(
    (t) =>
      !term ||
      t.title.toLowerCase().includes(term) ||
      t.messages.some((m) => m.text.toLowerCase().includes(term)),
  )
  const waiting = tasks.filter((t) => t.status === 'question').length
  return (
    <>
      <button
        className="chat-picker"
        aria-label="Chat history"
        title={title}
        aria-expanded={expanded}
        popoverTarget="chat-history"
      >
        <MessageCircle />
        <span>{title}</span>
        {waiting > 0 && <span className="count">{waiting}</span>}
        <ChevronDown />
      </button>
      <div
        id="chat-history"
        className="scope-dropdown recent"
        popover="auto"
        role="group"
        aria-label="Chat history"
        onToggle={(e) => {
          const visible = e.currentTarget.matches(':popover-open')
          expand(visible)
          if (visible) e.currentTarget.querySelector('input')?.focus()
          else search('')
        }}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('button'))
            e.currentTarget.hidePopover()
        }}
      >
        <label>
          <Search />
          <input
            type="search"
            aria-label="Search chats"
            placeholder="Search chats"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {expanded &&
          (matches.length ? (
            <TaskList items={matches} state={state} open={open} current={current} />
          ) : (
            <p>{term ? 'No matching chats' : 'No chats yet'}</p>
          ))}
        <button className="all-history" onClick={history}>
          All chats and review history
          <ChevronRight />
        </button>
      </div>
    </>
  )
}

function App() {
  const { busy: sending, error, setError, perform } = useAction()
  const sendRevision = useTaskPost()
  const { state, refresh, status } = useFeed()
  const offline = status === 'offline' || status === 'disconnected'
  const [route, setScreen] = useState(currentScreen)
  const { direct, chats, chat, thread, reviewed, selected, page } = resolveScreen(route, state)
  const narrow = useNarrowScreen()
  const workspace = !!chat || (!narrow && direct && page === 'Review feed')
  const [dialog, setModal] = useState<Dialog>(() => {
    try {
      if (sessionStorage.getItem('slopworks.paired')) {
        sessionStorage.removeItem('slopworks.paired')
        return { kind: 'settings' }
      }
    } catch {
      /* storage unavailable */
    }
    return { kind: '' }
  })
  const [notice, setNotice] = useState('')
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
      setScreen(currentScreen())
      setModal({ kind: '' })
    }
    const onMessage = ({ data }: MessageEvent<{ open?: string }>) => {
      if (data?.open && /^(task\/)?[\da-f-]{36}$/.test(data.open)) {
        history.replaceState(null, '', '#' + data.open)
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
    if (!state) return
    const target = thread ?? state.runs.find((r) => r.id === selected)
    if (target && project && project !== target.project)
      setProject(projects.some((p) => p.id === target.project) ? target.project : ALL_PROJECTS)
  }, [selected, state, project, thread])
  useEffect(() => {
    document.title =
      'Slopworks · ' +
      (thread?.title ?? (chat ? 'New chat' : chats && page === 'Activity' ? 'Chats' : page))
  }, [page, thread?.title, !!chat, chats])
  if (status === 'pairing') return <PairPhone />
  if (!state && (status === 'offline' || status === 'required' || status === 'expired'))
    return <PhoneGate access={status} />
  if (!state)
    return (
      <p className="initial">
        {offline ? 'Cannot reach Slopworks. Reconnecting…' : 'Loading reviews…'}
      </p>
    )
  const { runs } = state
  const remote = state.access === 'phone'
  const tasks = (state.tasks ?? [])
    .filter((t) => !project || t.project === project)
    .sort((a, b) => b.updated - a.updated)
  const questions = tasks.filter((t) => t.status === 'question')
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
  const options = projects.map((project) => ({
    project,
    id: project.id,
    label: projectLabel(project),
    count: pendingCount(project.id),
  }))
  const scopes = canShowAll
    ? [{ id: ALL_PROJECTS, label: 'All projects', count: open.length }, ...options]
    : options
  function close() {
    setModal({ kind: '' })
    setError('')
  }
  function go(next: Screen) {
    setScreen(next)
    history.replaceState(
      null,
      '',
      location.pathname +
        (typeof next === 'object'
          ? 'chat' in next
            ? '#task/' + next.chat
            : '#' + next.review
          : ''),
    )
    close()
    window.scrollTo(0, 0)
  }
  function switchTo(id: string) {
    setProject(id)
    go(chat && direct ? { chat: '' } : 'Review feed')
  }
  function settings(id: string) {
    setModal({ kind: 'edit', id })
  }
  function manage(id: string) {
    setModal({ kind: 'repositories', id })
  }
  function showTask(id: string) {
    go({ chat: id })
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
    setModal(projects.length ? { kind: 'import', parent: run } : { kind: 'connect' })
  }
  const showCommand = !!projects.length && !state.cloud && !remote
  const pilots =
    state.autopilots
      ?.filter((a) => !project || a.project === project)
      .map((a) => progress(state, a)) ?? []
  const ongoing = pilots.filter((p) => !p.reason)
  function showPilot(id = ongoing[0]?.id ?? pilots[0]?.id ?? '') {
    setModal({ kind: 'autopilot', id })
  }
  const stopPilot = (id: string) =>
    send('autopilot', { action: 'stop', id }, 'Autopilot stopped. Reviews kept.')
  const [submitLabel, SubmitIcon, next] = direct
    ? (['New chat', Plus, 'chat'] as const)
    : remote
      ? (['Settings', Settings, 'settings'] as const)
      : !projects.length
        ? (['Connect project', Plus, 'connect'] as const)
        : (['Import change', Plus, 'import'] as const)
  const submit = () => (next === 'chat' ? showTask('') : setModal({ kind: next }))
  async function saved(p: Project) {
    await refresh()
    setProject(p.id)
    go('Projects')
    setNotice('Project saved')
  }
  function send(path: string, body: object, message: string) {
    return perform(async () => {
      await request(path, body)
      await refresh()
      setNotice(message)
    })
  }
  const renderDialog = () => {
    const common = { state, close }
    switch (dialog.kind) {
      case '':
        return null
      case 'phone':
        return state.access === 'local' && <PhoneSettings close={close} />
      case 'settings':
        return (
          <Modal title="Settings" close={close}>
            <ThemeSwitch />
            {state.cloud && <MacFeedLink />}
            {state.access === 'local' && <PhoneLink onClick={() => setModal({ kind: 'phone' })} />}
            {remote && <PhonePreferences email={state.emailLogin} />}
            {state.access === 'local' && showCommand && (
              <button className="pilot-option" onClick={() => setModal({ kind: 'submit' })}>
                <Settings2 />
                <span>
                  <strong>Agent permissions</strong>
                  <small>Project access and review imports</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {showCommand && !direct && (
              <Button variant="outline" onClick={() => showPilot()}>
                Autopilot
              </Button>
            )}
            <p>
              {state.cloud
                ? 'Approvals publish to GitHub.'
                : 'Approvals fast-forward your local checkout. Nothing is pushed.'}
            </p>
          </Modal>
        )
      case 'submit':
        return <SubmitHelp {...common} project={project} refresh={refresh} manual={() => start()} />
      case 'autopilot': {
        const pilot = state.autopilots?.find((a) => a.id === dialog.id)
        return (
          <AutopilotPanel
            {...common}
            project={project}
            session={pilot && progress(state, pilot)}
            disabled={sending}
            stop={stopPilot}
            view={(id) => go({ review: id })}
            setup={() => (direct ? go({ chat: '', auto: true }) : showPilot(''))}
          />
        )
      }
      case 'import':
        return (
          <ImportReview
            projects={projects}
            initial={selectedProject}
            parent={dialog.parent}
            close={close}
            done={async (id, run) => {
              await refresh()
              setProject(id)
              go({ review: run })
              setNotice('Review imported')
            }}
          />
        )
      case 'connect':
        return <ProjectEditor kind="connect" {...common} saved={saved} />
      case 'edit':
      case 'repositories':
      case 'disconnect': {
        const edit = projects.find((p) => p.id === dialog.id)
        if (!edit) return null
        if (dialog.kind === 'disconnect')
          return (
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
                    if (
                      await send('projects/' + edit.id + '/disconnect', {}, 'Project disconnected')
                    )
                      go('Projects')
                  }}
                >
                  Disconnect
                </Button>
              </div>
            </Modal>
          )
        if (dialog.kind === 'repositories' || edit.linked?.length)
          return (
            <Repositories
              {...common}
              project={edit}
              refresh={refresh}
              settings={dialog.kind === 'edit'}
            />
          )
        return (
          <ProjectEditor
            kind="project"
            {...common}
            key={edit.id}
            project={edit}
            saved={saved}
            manage={pendingCount(edit.id) ? undefined : () => manage(edit.id)}
            disconnect={() => setModal({ kind: 'disconnect', id: edit.id })}
          />
        )
      }
    }
  }
  const renderReview = (r: Run, attach?: import('./ChatWorkspace').AttachMark) => (
    <Review
      key={r.id}
      initial={r}
      history={revisionHistory(r, runs)}
      state={state}
      project={choose(r.project)}
      locked={sending}
      revise={start}
      conversation={showTask}
      attach={attach}
      act={async (run, decision) => {
        if (decision.action === 'send') {
          return perform(async () => {
            const { agent, reason, mark } = decision
            const { id } = await sendRevision({
              project: run.project,
              agent,
              review: run.id,
              text: reason,
              region: mark && 'width' in mark ? mark : undefined,
              moment: mark && 'seconds' in mark ? mark : undefined,
              image: mark && (await attachment(run.id, mark)),
            })
            await started(id)
          })
        }
        const ok = await send(
          'runs/' + run.id,
          decision,
          {
            approve: state.cloud ? 'Publication started' : 'Merged locally',
            reject: 'Change rejected',
            feedback: 'Feedback saved',
          }[decision.action],
        )
        if (ok && decision.action !== 'feedback' && selected) go('Review feed')
        return ok
      }}
    />
  )
  const projectMenu = (
    <ProjectDropdown options={scopes} selection={selection} select={switchTo}>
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
          <Button variant="outline" onClick={() => go('Projects')}>
            <Settings2 /> Manage projects
          </Button>
          <Button onClick={() => setModal({ kind: 'connect' })}>
            <Plus />
            Connect project
          </Button>
        </div>
      )}
    </ProjectDropdown>
  )
  const count = project ? pendingCount(project) : open.length
  const tabs = (
    <div className="feed-tabs">
      <button
        aria-pressed={page === 'Review feed' && !reviewed && !selected && !thread}
        onClick={() => go('Review feed')}
      >
        For review
        {!narrow && count > 0 && (
          <span className="count" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      <button aria-pressed={reviewed} onClick={() => go('Reviewed')}>
        Reviewed
      </button>
    </div>
  )
  const toolbar = (panes?: ReactNode) => {
    const connection = offline
      ? 'Reconnecting'
      : state.cloud
        ? 'GitHub releases'
        : remote
          ? 'Connected to Mac'
          : 'Local releases'
    return (
      <header className="workspace-bar">
        <div className="project-access">
          <Brand />
          {projectMenu}
          <span
            className={'dot' + (offline ? ' offline' : '')}
            title={connection}
            role="img"
            aria-label={connection}
          />
        </div>
        {tabs}
        <div className="chat-access">
          {panes}
          {chats ? (
            <ChatHistory
              tasks={tasks}
              state={state}
              current={thread?.id}
              open={showTask}
              history={() => go('Activity')}
            />
          ) : (
            <button onClick={() => go('Activity')}>
              <Activity /> Activity
            </button>
          )}
          {next !== 'settings' && (
            <button
              className={direct ? 'start-chat' : 'create'}
              aria-label={submitLabel}
              title={submitLabel}
              onClick={submit}
            >
              <SubmitIcon />
              {!direct && submitLabel}
            </button>
          )}
          <button
            className="icon"
            aria-label="Settings"
            title="Settings"
            onClick={() => setModal({ kind: 'settings' })}
          >
            <Settings />
          </button>
        </div>
      </header>
    )
  }
  const renderFeed = () => {
    const pending = tasks.filter((t) => t.status === 'question' || t.status === 'working')
    const feed = selected ? runs.filter((r) => r.id === selected) : scoped
    const current = selected ? feed[0] : undefined
    const active = reviewed ? [] : feed.filter(busy)
    const shown = selected
      ? feed.filter(
          (r) => r.checks?.length && !busy(r) && !['failed', 'cancelled'].includes(r.status),
        )
      : reviewed
        ? feed.filter((r) => ['approved', 'rejected'].includes(r.status))
        : reviewOrder(feed.filter((r) => r.status === 'review'))
    const inbox = !selected && !reviewed
    const idle = inbox && !active.length
    const latest = reviewed ? undefined : feed.at(0)
    return (
      <>
        {narrow && (
          <div className="feed-heading">
            {selected ? (
              <button className="plain back" onClick={() => go('Activity')}>
                <ArrowLeft />
                {chats ? 'Chats' : 'Activity'}
              </button>
            ) : (
              tabs
            )}
          </div>
        )}
        {inbox && (!!ongoing.length || !!pending.length) && (
          <div className="pilot-bars">
            {pending
              .filter((t) => t.status === 'question' || !ongoing.some((p) => p.id === t.autopilot))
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
        {active.map((r) => (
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
                onClick={() => send('runs/' + r.id, { action: 'cancel' }, 'Verification stopped')}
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
        {latest && (latest.status === 'failed' || (latest.status === 'review' && latest.error)) && (
          <section className="card warn">
            <strong>
              {latest.status === 'review' ? 'Release interrupted' : 'Verification failed'} ·{' '}
              {latest.goal}
            </strong>
            <p>{latest.error}</p>
            <Button variant="outline" onClick={() => go('Activity')}>
              Activity
            </Button>
          </section>
        )}
        {shown.length ? (
          <Feed key={selection + reviewed + selected}>{shown.map((run) => renderReview(run))}</Feed>
        ) : idle && pending.length ? (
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
        ) : idle && ongoing.length ? (
          <section className="empty">
            <Repeat2 />
            <h2>Waiting for the next change</h2>
            <p>Keep your coding agent running. Its next submission will appear here.</p>
            <Button variant="outline" onClick={() => showPilot()}>
              View Autopilot
            </Button>
          </section>
        ) : (
          (idle || reviewed) && (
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
                {reviewed
                  ? 'Approved and rejected changes will appear here.'
                  : direct
                    ? 'Start a chat to create a change for review.'
                    : remote
                      ? projects.length
                        ? 'Install Codex or Claude Code on the Mac to start a task.'
                        : 'Connect your first project on the Mac.'
                      : 'Bring a finished branch or commit here to compare it before release.'}
              </p>
              {!workspace && (
                <Button onClick={submit}>
                  <SubmitIcon />
                  {submitLabel}
                </Button>
              )}
            </section>
          )
        )}
      </>
    )
  }
  const renderMain = () =>
    workspace ? (
      <ChatWorkspace
        key={thread?.id ?? 'new'}
        narrow={narrow}
        toolbar={toolbar}
        route={route}
        state={state}
        task={thread}
        refresh={refresh}
        pilot={showPilot}
        renderReview={renderReview}
        inbox={!thread && !narrow ? renderFeed() : null}
        composer={
          chat?.chat || !direct ? (
            <section className="empty">
              <h2>{offline ? 'Reconnecting…' : 'Chat unavailable'}</h2>
              <Button onClick={() => go('Activity')}>View history</Button>
            </section>
          ) : (
            <section className="task-home">
              <h2>What should we build?</h2>
              <TaskComposer
                key={selection + String(!!chat?.auto)}
                state={state}
                project={project}
                started={started}
                autopilot={chat?.auto}
              />
            </section>
          )
        }
      />
    ) : page === 'Review feed' ? (
      renderFeed()
    ) : (
      <>
        <div className="between heading">
          <h1>{page === 'Activity' && chats ? 'Chats' : page}</h1>
          {!remote && page === 'Projects' && (
            <Button onClick={() => setModal({ kind: 'connect' })}>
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
            {chats && <h2>Review history</h2>}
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
                    <Button variant="outline" onClick={() => go({ review: r.id })}>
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
            {options.map(({ project: p, label, count }) => (
              <section className="project-line" key={p.id}>
                <button className="project-overview" onClick={() => switchTo(p.id)}>
                  <ProjectIcon project={p} />
                  <span className="project-label">
                    <strong>{label}</strong>
                    <span>
                      {count ? count + ' awaiting review' : 'All caught up'} ·{' '}
                      {p.github?.branch ?? p.releaseBranch ?? p.path}
                    </span>
                  </span>
                  <ChevronRight size={16} />
                </button>
                {!remote && (
                  <div className="project-tools">
                    <button
                      title="Manage repositories"
                      disabled={settingsLocked(p) || !!count}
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
    )
  return (
    <div className={'shell' + (chat ? ' chatting' : '')}>
      {narrow ? (
        <aside>
          <Brand />
          {projectMenu}
          <nav className={next === 'settings' ? 'no-create' : undefined}>
            {(Object.keys(pages) as Page[]).map((name) => {
              const Icon = name === 'Activity' && chats ? MessageCircle : pages[name]
              return (
                <button
                  key={name}
                  aria-current={!chat && page === name ? 'page' : undefined}
                  onClick={() => go(name)}
                >
                  <Icon
                    fill={
                      !chat && name === 'Review feed' && page === name ? 'currentColor' : 'none'
                    }
                  />
                  {name === 'Activity' && chats ? 'Chats' : name}
                  {name === 'Activity' && questions.length > 0 && (
                    <span className="count">{questions.length}</span>
                  )}
                  {name === 'Review feed' && (
                    <span className="count">{project ? pendingCount(project) : open.length}</span>
                  )}
                </button>
              )
            })}
            <button className="mobile-settings" onClick={() => setModal({ kind: 'settings' })}>
              <Settings />
              Settings
            </button>
          </nav>
          {next !== 'settings' && (
            <button className="create" aria-label={submitLabel} onClick={submit}>
              <SubmitIcon />
              <span>{submitLabel}</span>
            </button>
          )}
        </aside>
      ) : (
        !workspace && toolbar()
      )}
      <main className={workspace ? 'feed workspace' : page === 'Review feed' ? 'feed' : ''}>
        {renderMain()}
        {offline && (
          <div role="status" className="toast">
            {status === 'offline' ? 'Mac offline. Reconnecting…' : 'Reconnecting to Slopworks…'}
          </div>
        )}
        {!offline && notice && (
          <div role="status" className="toast">
            {notice}
          </div>
        )}
      </main>
      {renderDialog()}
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
