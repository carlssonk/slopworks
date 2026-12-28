import { Autonomy } from './Autonomy'
import { Approaches } from './Approaches'
import { connections, defaults } from './team'
import { Faces, Lineup } from './Teammates'
import { StudioDetails, stageLabel } from './Studio'
import { Preferences, AppliedPreferences } from './Preferences'
import { ClaudeSessions } from './ClaudeCloud'
import { request } from './request'
import { ProjectEditor } from './ProjectEditor'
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
  Clock3,
  TriangleAlert,
  RotateCcw,
  Pencil,
  Bot,
} from 'lucide-react'
import {
  preferenceExamples,
  projectSuggestions,
  busy,
  queued,
  usingBuilder,
  online,
  type Run,
  type State,
} from './model'
import '@fontsource-variable/inter/index.css'
import './app.css'
import { revisionHistory } from './revisions'

import { Modal, ProjectIcon, labels, ago } from './shared'
import { Agents } from './Agents'
import { ThemeSwitch } from './ThemeSwitch'
import { Feed } from './Feed'
import { Review } from './Review'
const pages = {
  'Review feed': House,
  Activity: Activity,
  Projects: FolderGit2,
  Agents: Bot,
}
type Page = keyof typeof pages | 'Autonomy'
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
  const [strategy, setStrategy] = useState<'solo' | 'studio' | 'explore' | 'split'>('solo')
  const [goal, setGoal] = useState('')
  const [criteria, setCriteria] = useState('')
  const [planning, setPlanning] = useState(false)
  const studio = strategy === 'studio'
  const [target, setTarget] = useState('')
  const [modal, setModal] = useState('')
  const [retryId, setRetryId] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [suggestion, setSuggestion] = useState<string>()
  const [decision, setDecision] = useState<{ run: Run; action: string }>()
  function preferences(id: string, source?: string) {
    setTarget(id)
    setSuggestion(source)
    setNotice('')
    setModal('preferences')
  }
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
    if (!notice) {
      setDecision(undefined)
      return
    }
    const t = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(t)
  }, [notice])
  async function send(path: string, body: object, success: string) {
    setDecision(undefined)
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
  useEffect(() => {
    if (project && state && !state.projects.some((p) => p.id === project)) setProject('')
  }, [project, state?.projects])
  if (!state) return <p className="initial">{error || 'Opening Slopworks…'}</p>
  const { projects, runs, cloud, preview } = state
  const agent = preview ? 'Sample agent' : (state.agent ?? 'Coding agent')
  const pending = runs.filter(busy)
  const running = pending.filter((r) => !queued(r))
  const waiting = pending.filter(queued).reverse()
  const inFeed = [...running, ...waiting].filter((r) => !project || r.project === project)
  const machine = state.machines?.find((m) => m.id === state.target?.machine)
  const occupied = state.occupiedSlots ?? running.length
  const full =
    occupied >= (state.parallel ?? 1) ||
    !!(machine && running.filter((r) => usingBuilder(r, machine.id)).length >= machine.slots)
  const discovering = state.autonomy?.sessions.find((s) => !s.ended)?.findings.at(-1)
  const inspecting = discovering?.note === 'Looking for ideas' ? discovering.project : undefined
  const locked = (id: string) => inspecting === id || pending.some((r) => r.project === id)
  function status(run: Run): string {
    if (run.explore && (run.status === 'building' || run.status === 'verifying')) {
      if (run.phase === 'criteria') return 'Explore · Planning shared checks'
      return (
        'Explore · ' +
        run.explore.options
          .map((o, i) => (i ? 'B ' : 'A ') + (o.status === 'review' ? 'Verified' : status(o)))
          .join(' · ')
      )
    }
    const tasks = run.studio?.assignments.filter((a) => a.state === 'running')
    const current = tasks?.find((a) => a.role !== 'Slopworks') ?? tasks?.at(-1)
    const split = run.studio?.split
    if (current?.stage === 'build' && split?.plan)
      return 'Split · ' + split.plan.parts.map((part, i) => i + 1 + ' ' + part.state).join(' · ')
    if (current?.stage === 'correct' && split?.correctedBy)
      return 'Split · Builder ' + split.correctedBy + ' is correcting the change'
    if (current) return stageLabel(run, current)
    if (run.status === 'building' && run.resume === 'verification') return 'Restoring candidate'
    if (run.visualRepair && run.status === 'building') return 'Repairing visuals'
    if (run.visualRepair && run.status === 'verifying') return 'Checking visual repair'
    if (run.phase === 'criteria') return 'Planning checks'
    if (run.phase === 'plan') return 'Planning demo'
    if (run.phase === 'repair') return 'Repairing feature'
    if (run.refresh && run.status === 'building') return 'Updating review'
    if (run.awaitingVerification) return 'Waiting for verification'
    if (run.status === 'queued' && run.target && run.target.agent !== 'Claude Code Cloud') {
      const m = state!.machines?.find((m) => m.id === run.target!.machine)
      if (m?.paused) return 'Queued · Runner paused'
      if (!m || !online(m) || !m.agents.includes(run.target.agent))
        return 'Queued · Runner unavailable'
    }
    return labels[run.status]
  }
  const reviews = runs.filter(
    (r) => r.status === 'review' && !pending.some((a) => r.id === a.parent),
  )
  const available = projects.filter(
    (p) => !locked(p.id) && !reviews.some((r) => r.project === p.id),
  )
  const allProjects = [...projects, ...(state.disconnected ?? [])]
  const choose = (id: string) => allProjects.find((p) => p.id === id)!
  const blocked = (id: string) =>
    inspecting === id || runs.some((r) => r.project === id && (busy(r) || r.status === 'review'))
  const current = selected ? runs.find((r) => r.id === selected) : undefined
  const recentDecision =
    decision?.action === 'redirect'
      ? runs.find(
          (r) => r.parent === decision.run.id && r.feedback && !r.visualRepair && !r.rerecord,
        )
      : runs.find((r) => r.id === decision?.run.id)
  const recentExample =
    recentDecision &&
    preferenceExamples(recentDecision, state.preferences?.[recentDecision.project]).find(
      (e) =>
        e.kind ===
        (decision?.action === 'redirect'
          ? 'Redirected'
          : decision?.action === 'approve'
            ? 'Approved'
            : 'Rejected'),
    )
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
    setGoal('')
    setCriteria('')
    setStrategy('solo')
    setTarget(project || available[0]?.id || projects[0]?.id || '')
    setModal(projects.length ? 'new' : 'connect')
  }
  const selectedProject = projects.find((p) => p.id === project)
  const editing = modal === 'editRetry' ? runs.find((r) => r.id === retryId) : undefined
  const publishing = modal === 'retryPublish' ? runs.find((r) => r.id === retryId) : undefined
  const actionable = editing
    ? projects.find((p) => p.id === editing.project)
    : available.find((p) => p.id === target)
  const studioSupported =
    !!state.studioAvailable &&
    actionable?.runner?.kind === 'browser' &&
    (cloud
      ? !actionable.repository || state.target?.agent === 'Claude Code Cloud'
      : !actionable.runner.web && !actionable.repository)
  const canExplore =
    state.exploreAvailable !== undefined &&
    !cloud &&
    !preview &&
    !actionable?.repository &&
    (!actionable?.runner ||
      (actionable.runner.kind === 'browser' && !actionable.runner.web && state.exploreAvailable))
  const exploring = !editing && strategy === 'explore'
  const canSplit = !cloud && !preview && state.splitAvailable && studioSupported
  const splitting = editing ? !!editing.studio?.split : strategy === 'split'
  const profiles = state.team ?? defaults
  const choices = connections(state)
  const connectionFor = (role: keyof typeof profiles) =>
    choices.find((c) => c.key === profiles[role].connection)?.label ?? 'Unavailable'
  const builderChoices =
    !editing && splitting && state.agent !== 'External agent'
      ? [
          { key: 'default', label: profiles.Mika.name + ' · ' + connectionFor('Mika') },
          ...choices.filter((c) => c.key !== 'default' && c.label !== connectionFor('Mika')),
        ]
      : exploring && state.occupiedSlots !== undefined && state.agent !== 'External agent'
        ? choices.filter((choice) => choice.key !== state.localAgent)
        : []
  const team = editing ? !!editing.studio : studio || splitting
  async function retry(run: Run, edit?: { goal: string; criteria: string }) {
    if (await send('runs/' + run.id, { action: 'retry', edit }, 'Retry submitted'))
      go('Review feed', run.project)
  }
  function recovery(run: Run) {
    if (choose(run.project).disconnected) return null
    if (run.status === 'review' && run.error)
      return (
        <div className="recovery">
          <Button
            size="sm"
            disabled={sending || locked(run.project)}
            onClick={() => {
              setRetryId(run.id)
              setModal('retryPublish')
            }}
          >
            <RotateCcw size={15} /> Retry publication
          </Button>
        </div>
      )
    if (run.status !== 'failed') return null
    if (run.autonomy)
      return (
        <Button size="sm" variant="outline" onClick={() => go('Autonomy')}>
          View session
        </Button>
      )
    if (run.studio && runs.some((r) => r.retryOf === run.id))
      return <p>See the newer attempt in Activity.</p>
    if (run.parent && !runs.some((r) => r.id === run.parent && r.status === 'review'))
      return <p>The original review is closed.</p>
    const blockedBy = locked(run.project)
      ? 'Wait for the current run to finish.'
      : reviews.some((r) => r.project === run.project && run.parent !== r.id)
        ? 'Resolve the open review before retrying.'
        : null
    const disabled = sending || !!blockedBy
    return (
      <div className="recovery">
        {run.studio?.split?.soloReason && (
          <Button
            size="sm"
            disabled={disabled}
            onClick={() => {
              newGoal()
              setTarget(run.project)
              setGoal(run.goal)
              setCriteria(run.criteria)
            }}
          >
            Try Solo
          </Button>
        )}
        {run.visualRepair && <p>The original review is still available.</p>}
        <Button size="sm" disabled={disabled} onClick={() => void retry(run)}>
          <RotateCcw size={15} />{' '}
          {run.saved
            ? 'Retry verification'
            : run.refresh
              ? 'Retry update'
              : run.rerecord
                ? 'Retry recording'
                : run.studio?.split?.plan?.parts.filter((p) => p.state === 'ready').length === 1
                  ? 'Retry failed part'
                  : 'Retry'}
        </Button>
        {!run.explore && !run.refresh && !run.rerecord && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              setRetryId(run.id)
              setTarget(run.project)
              setModal('editRetry')
            }}
          >
            <Pencil size={14} /> Edit &amp; retry
          </Button>
        )}
        {blockedBy ? (
          <span>{blockedBy}</span>
        ) : run.saved ? (
          <span>Reuses the saved commit</span>
        ) : run.requirements && !run.rerecord ? (
          <span>
            {run.studio?.split?.plan?.parts.some((p) => p.state === 'ready')
              ? 'Keeps completed parts and checks'
              : 'Reuses acceptance criteria'}
          </span>
        ) : null}
      </div>
    )
  }
  function review(r: Run) {
    return (
      <Review
        key={r.id}
        initial={r}
        history={revisionHistory(r, runs)}
        project={choose(r.project)}
        preview={preview}
        agent={agent}
        state={state!}
        locked={sending || locked(r.project)}
        act={async (candidate, action, reason, region, moment) => {
          const comparison = runs.find((group) =>
            group.explore?.options.some((o) => o.id === candidate.id),
          )
          const ok = await send(
            'runs/' + (comparison ?? candidate).id,
            { action, reason, region, moment, option: comparison ? candidate.id : undefined },
            action === 'approve'
              ? cloud
                ? 'Approval recorded. Checking the remote branch.'
                : 'Merged locally into ' + candidate.branch
              : action === 'reject'
                ? 'Change rejected'
                : action === 'rerecord'
                  ? 'Feature demo requested'
                  : action === 'refresh'
                    ? 'Review update requested'
                    : action === 'retry'
                      ? 'Retry submitted'
                      : 'Revision requested',
          )
          if (ok) {
            if (!preview && ['approve', 'redirect', 'reject'].includes(action))
              setDecision({ run: comparison ?? candidate, action })
            go('Review feed')
          }
          return ok
        }}
      />
    )
  }
  const failures = projects
    .filter((p) => !project || project === p.id)
    .map((p) => runs.find((r) => r.project === p.id))
    .filter(
      (r): r is Run =>
        !r?.dismissed && (r?.status === 'failed' || (r?.status === 'review' && !!r.error)),
    )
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
          {(Object.keys(pages) as (keyof typeof pages)[]).map((name) => {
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
        <button className="create" aria-label="New objective" onClick={newGoal}>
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
          <div>
            {preview ? 'Cloud preview' : cloud ? 'Cloud runner' : 'Local runner'}
            <div className="mt-1 font-normal">
              {occupied}/{state.parallel ?? 1} busy
              {waiting.length ? ' · ' + waiting.length + ' queued' : ''}
            </div>
          </div>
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
            {state.autonomyAvailable && (page === 'Agents' || page === 'Activity') && (
              <Button variant="outline" onClick={() => go('Autonomy')}>
                <Clock3 />
                Autonomy
              </Button>
            )}
            {page === 'Autonomy' && (
              <Button variant="outline" onClick={() => go('Agents')}>
                <ArrowLeft />
                Agents
              </Button>
            )}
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
            {page === 'Review feed' && !shown.length && recentDecision && recentExample && (
              <button
                className="remember"
                onClick={() => preferences(recentDecision.project, recentExample.source)}
              >
                Remember…
              </button>
            )}
          </div>
        )}
        {page === 'Review feed' && (
          <>
            {inspecting && !reviewed && !current && (!project || project === inspecting) && (
              <section className="card between running">
                <LoaderCircle className="spin" />
                <span>Autonomy · Inspecting {choose(inspecting).name}</span>
                <Button variant="outline" onClick={() => go('Autonomy')}>
                  View session
                </Button>
              </section>
            )}
            {!reviewed &&
              !current &&
              inFeed.map((active) => (
                <section key={active.id} className="card between running">
                  {active.studio ? (
                    <Faces run={active} />
                  ) : queued(active) ? (
                    <Clock3 />
                  ) : (
                    <LoaderCircle className="spin" />
                  )}
                  <div>
                    <strong>
                      {status(active)} · {choose(active.project).name}
                    </strong>
                    <p>{active.goal}</p>
                    <ClaudeSessions run={active} latest />
                  </div>
                  {active.status !== 'publishing' && (
                    <Button
                      variant="outline"
                      disabled={sending}
                      onClick={() =>
                        send(
                          'runs/' + active.id,
                          { action: 'cancel' },
                          queued(active) ? 'Removed from queue' : 'Stopping run',
                        )
                      }
                    >
                      <Square />
                      {active.studio ? <Faces run={active} /> : queued(active) ? 'Cancel' : 'Stop'}
                    </Button>
                  )}
                </section>
              ))}
            {!current &&
              !reviewed &&
              failures.map((latest) => (
                <section key={latest.id} className="card warn failure">
                  <div className="between">
                    <div className="row">
                      <TriangleAlert />
                      {latest.status === 'review'
                        ? 'Publication unconfirmed'
                        : 'Last run failed'} · {choose(latest.project).name}
                    </div>
                    <button
                      className="icon"
                      title="Dismiss"
                      aria-label="Dismiss warning"
                      disabled={sending}
                      onClick={() =>
                        void send(
                          'runs/' + latest.id,
                          { action: 'dismiss' },
                          'Warning dismissed. History is in Activity.',
                        )
                      }
                    >
                      <X />
                    </button>
                  </div>
                  <strong>{latest.goal}</strong>
                  <p>{latest.error}</p>
                  {latest.studio && <Lineup run={latest} />}
                  {recovery(latest)}
                </section>
              ))}
            {shown.length > 0 && <Feed>{shown.map(review)}</Feed>}
            {((!inFeed.length &&
              !failures.length &&
              (!inspecting || (!!project && project !== inspecting))) ||
              reviewed) &&
              !shown.length && (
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
                      ? 'Connect a repository to start building.'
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
        {page === 'Autonomy' && (
          <Autonomy
            state={state}
            refresh={refresh}
            agents={() => go('Agents')}
            open={(id) => {
              go('Review feed')
              setSelected(id)
            }}
          />
        )}
        {page === 'Activity' && (
          <section className="card list">
            {runs.map((r) => (
              <div key={r.id}>
                <div className="between">
                  <strong>{r.goal}</strong>
                  <span className="row">{status(r)}</span>
                </div>
                <div className="between">
                  <p>
                    {choose(r.project).name} ·{' '}
                    {r.autonomy
                      ? 'Autonomy'
                      : r.refresh
                        ? 'Review update'
                        : r.explore
                          ? 'Explore'
                          : r.studio?.split
                            ? 'Split'
                            : r.provider}{' '}
                    · v{r.revision}
                    {r.attempt ? ' · Attempt ' + r.attempt : ''} · {ago(r.time)}
                  </p>
                  {(r.checks || r.explore?.options.some((o) => o.status === 'review')) && (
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
                <ClaudeSessions run={r} />
                <StudioDetails run={r} activity />
                {r.visualRepair && (
                  <p>
                    Visual repair · {r.visualRepair.view} · {r.visualRepair.kind}
                  </p>
                )}
                {(r.error || r.reason || r.feedback) && (
                  <p className="quote">{r.error || r.reason || r.feedback}</p>
                )}
                {!!r.publicationFailures?.length && (
                  <details className="text-sm mt-2">
                    <summary>Publication failures ({r.publicationFailures.length})</summary>
                    {r.publicationFailures.map((failure, i) => (
                      <p key={i}>
                        {ago(failure.time)} · {failure.error}
                      </p>
                    ))}
                  </details>
                )}
                {!preview &&
                  !choose(r.project).disconnected &&
                  choose(r.project).runner?.kind !== 'cli' &&
                  preferenceExamples(r, state.preferences?.[r.project]).length > 0 && (
                    <button
                      className="plain"
                      onClick={() =>
                        preferences(
                          r.project,
                          preferenceExamples(r, state.preferences?.[r.project])[0].source,
                        )
                      }
                    >
                      Remember a preference
                      <ChevronRight />
                    </button>
                  )}
                {recovery(r)}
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
                {p.runner && p.runner.kind !== 'cli' && p.runner.web && (
                  <>
                    <dt>Cloudflare build</dt>
                    <dd>{p.runner.web.build?.join(' ') ?? 'Automatic'}</dd>
                    <dt>App server</dt>
                    <dd>
                      {p.runner.web.start?.join(' ') ?? 'Automatic'} · {p.runner.web.port}
                      {p.runner.web.path}
                    </dd>
                  </>
                )}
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
                <dd>
                  {p.repository
                    ? 'Full repository access · Claude Code Cloud'
                    : p.editable.join(', ')}
                </dd>
                {!!p.visible.length && (
                  <>
                    <dt>Required elements</dt>
                    <dd>{p.visible.join(', ')}</dd>
                  </>
                )}
              </dl>
              {!preview && p.runner?.kind !== 'cli' && (
                <div className="between wrap">
                  <p>
                    {state.preferences?.[p.id]?.rules.length || 0} saved ·{' '}
                    {projectSuggestions(state, p.id).length} suggested
                  </p>
                  <Button variant="outline" onClick={() => preferences(p.id)}>
                    Visual preferences
                  </Button>
                </div>
              )}
              {p.instructions && <p className="quote whitespace-pre-wrap">{p.instructions}</p>}
              <div className="between wrap">
                <p>
                  {p.guidance?.length
                    ? 'Reads ' + p.guidance.join(', ')
                    : 'Settings saved in Slopworks'}
                </p>
                <div className="row wrap">
                  <Button
                    variant="ghost"
                    disabled={sending || blocked(p.id)}
                    title={
                      blocked(p.id) ? 'Finish this project’s runs and reviews first.' : undefined
                    }
                    onClick={() => {
                      setTarget(p.id)
                      setModal('disconnect')
                    }}
                  >
                    Disconnect
                  </Button>
                  <Button
                    variant="outline"
                    disabled={sending || blocked(p.id)}
                    onClick={() => {
                      setTarget(p.id)
                      setModal('editProject')
                    }}
                  >
                    Edit settings
                  </Button>
                </div>
              </div>
            </section>
          ))}
        {page === 'Agents' && (
          <>
            <Agents
              refresh={refresh}
              state={state}
              send={send}
              sending={sending}
              request={request}
            />
            <section className="card project">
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
          </>
        )}
      </main>
      {modal === 'preferences' && (
        <Preferences
          state={state}
          project={choose(target)}
          source={suggestion}
          refresh={refresh}
          close={() => setModal('')}
        />
      )}
      {modal === 'disconnect' && (
        <Modal title="Disconnect project?" close={() => setModal('')}>
          <p>
            Remove <strong className="break-all">{choose(target).path}</strong> from your active
            projects? You can reconnect later with the saved settings. Past reviews and recordings
            will stay in Activity.
          </p>
          <p>
            {cloud
              ? 'GitHub App access and repository files stay unchanged.'
              : 'Your local checkout stays unchanged.'}
          </p>
          <div className="end wrap">
            <Button variant="outline" onClick={() => setModal('')}>
              Cancel
            </Button>
            <Button
              disabled={sending || blocked(target)}
              onClick={() => send('projects/' + target + '/disconnect', {}, 'Project disconnected')}
            >
              Disconnect project
            </Button>
          </div>
        </Modal>
      )}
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
      {(modal === 'connect' || modal === 'editProject') && (
        <ProjectEditor
          state={state}
          project={modal === 'editProject' ? choose(target) : undefined}
          close={() => setModal('')}
          saved={async () => {
            await refresh()
            setNotice(modal === 'connect' ? 'Project connected' : 'Project settings saved')
            setModal('')
            go('Projects')
          }}
        />
      )}
      {publishing && (
        <Modal title="Retry publication?" close={() => setModal('')}>
          <p>
            Slopworks will check <b>{choose(publishing.project).name}</b> on{' '}
            <b>{publishing.branch}</b> before pushing the reviewed commit{' '}
            <code>{publishing.candidate?.slice(0, 8)}</code>. If it’s already published, Slopworks
            will mark it approved. If the branch moved elsewhere, publication will stop.
          </p>
          <div className="end">
            <Button variant="outline" onClick={() => setModal('')}>
              Cancel
            </Button>
            <Button
              disabled={
                sending ||
                locked(publishing.project) ||
                publishing.status !== 'review' ||
                !publishing.error
              }
              onClick={async () => {
                if (
                  await send('runs/' + publishing.id, { action: 'approve' }, 'Publication checked.')
                )
                  go('Review feed', publishing.project)
              }}
            >
              Check and publish
            </Button>
          </div>
        </Modal>
      )}
      {(modal === 'new' || editing) && (
        <Modal title={editing ? 'Edit & retry' : 'New objective'} close={() => setModal('')}>
          <form
            className={
              exploring || splitting ? 'explore-brief gap-3' : !preview ? 'gap-3' : undefined
            }
            onSubmit={async (e) => {
              e.preventDefault()
              if (exploring && planning) return
              const data = new FormData(e.currentTarget)
              if (editing) {
                await retry(editing, {
                  goal: String(data.get('goal')),
                  criteria: String(data.get('criteria')),
                })
                return
              }
              if (
                await send(
                  'runs',
                  {
                    project: target,
                    goal: data.get('goal'),
                    criteria: data.get('criteria'),
                    mode: splitting ? 'split' : exploring ? 'explore' : team ? 'studio' : undefined,
                    builders: builderChoices.length
                      ? [data.get('firstBuilder'), data.get('secondBuilder')]
                      : undefined,
                    directions: exploring ? [data.get('first'), data.get('second')] : undefined,
                  },
                  'Objective submitted',
                )
              )
                go('Review feed')
            }}
          >
            <label>
              Project
              <NativeSelect
                disabled={!!editing}
                value={target}
                onChange={(e) => {
                  setStrategy('solo')
                  setTarget(e.target.value)
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {actionable ? (
              <>
                {(!preview || state.studioAvailable) && !editing && (
                  <div className="grid gap-1">
                    <div className="seg w-fit" role="group" aria-label="Build mode">
                      <button
                        type="button"
                        aria-pressed={strategy === 'solo'}
                        onClick={() => setStrategy('solo')}
                      >
                        Solo
                      </button>
                      <button
                        type="button"
                        disabled={!studioSupported}
                        aria-pressed={studio}
                        onClick={() => setStrategy('studio')}
                      >
                        Studio
                      </button>
                      {canExplore && (
                        <button
                          type="button"
                          aria-pressed={exploring}
                          onClick={() => setStrategy('explore')}
                        >
                          Explore
                        </button>
                      )}
                      {canSplit && (
                        <button
                          type="button"
                          aria-pressed={splitting}
                          onClick={() => setStrategy('split')}
                        >
                          Split
                        </button>
                      )}
                    </div>
                    {!studioSupported && !exploring && (
                      <p>
                        {cloud
                          ? !state.studioAvailable
                            ? 'Studio needs a paired Codex or Claude Code runner, or Claude Code Cloud. Use the same connection for visual review or turn it off.'
                            : 'Studio needs a browser project. Repository access requires Claude Code Cloud.'
                          : state.studioAvailable
                            ? 'Studio is available for local browser projects with editable files.'
                            : 'Studio needs a planning connection. Use the same connection for visual review or turn it off.'}
                      </p>
                    )}
                  </div>
                )}
                {team && (
                  <>
                    {splitting ? (
                      <>
                        <p>
                          {profiles.Atlas.name} divides the work between two builders.{' '}
                          {profiles.Scout.name} reviews one combined result. The team shares one
                          correction, including conflicts.
                        </p>
                        {editing?.studio?.split && (
                          <p>
                            Builders ·{' '}
                            {editing.studio.split.builders
                              .map((b) => (b === 'default' ? connectionFor('Mika') : b))
                              .join(' and ')}
                          </p>
                        )}
                        {!!builderChoices.length && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {['firstBuilder', 'secondBuilder'].map((name, i) => (
                              <label key={name}>
                                Builder {i + 1}
                                <NativeSelect name={name}>
                                  {builderChoices.map((c) => (
                                    <option key={c.key} value={c.key}>
                                      {c.label}
                                    </option>
                                  ))}
                                </NativeSelect>
                              </label>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p>
                        Each teammate starts a fresh session. The team can correct the code once.
                        Expand a teammate to see their instructions and inputs.
                      </p>
                    )}
                    {splitting ? (
                      <details>
                        <summary>Team and file access</summary>
                        <p className="my-2">
                          Independent parts can use two slots. Dependencies and shared files run in
                          sequence. Both builders use {profiles.Mika.name}’s instructions in
                          separate sessions and receive their own files, guidance and any changes
                          needed from their teammate. If the work cannot be divided safely, you can
                          switch to Solo.
                        </p>
                        <Lineup state={state} />
                      </details>
                    ) : (
                      <Lineup state={state} />
                    )}
                  </>
                )}
                <label>
                  What should change?
                  <Textarea
                    name="goal"
                    className={team ? 'min-h-20' : undefined}
                    value={editing ? undefined : goal}
                    defaultValue={editing?.goal}
                    onChange={(e) => setGoal(e.target.value)}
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
                  <Input
                    name="criteria"
                    value={editing ? undefined : criteria}
                    defaultValue={editing?.criteria}
                    onChange={(e) => setCriteria(e.target.value)}
                    maxLength={120}
                    placeholder="Exact phrase to check"
                  />
                </label>
                {exploring && (
                  <Approaches
                    state={state}
                    project={actionable}
                    goal={goal}
                    criteria={criteria}
                    builders={builderChoices}
                    planning={planning}
                    setPlanning={setPlanning}
                  />
                )}
                {!preview && actionable.runner?.kind !== 'cli' && (
                  <AppliedPreferences
                    upcoming
                    rules={state.preferences?.[actionable.id]?.rules.map((r) => r.text)}
                  />
                )}
                {editing?.feedback && <p className="quote">{editing.feedback}</p>}
                <p>
                  {editing && (
                    <>
                      {editing.parent
                        ? 'This rebuilds the revision with the original feedback and attachments. '
                        : 'This starts a fresh build on the latest commit. '}
                      The failed attempt stays in Activity.{' '}
                    </>
                  )}
                  {preview ? (
                    'This preview applies a scripted edit to the sample repository.'
                  ) : actionable.repository && state.target?.agent !== 'Claude Code Cloud' ? (
                    'Select Claude Code Cloud in Agents or disable repository access in project settings.'
                  ) : (
                    <>
                      {splitting
                        ? profiles.Atlas.name + ' (' + connectionFor('Atlas') + ')'
                        : exploring
                          ? 'Each builder'
                          : team
                            ? 'The Studio builder'
                            : agent}{' '}
                      receives{' '}
                      {actionable.repository
                        ? 'a repository snapshot for local execution'
                        : [...actionable.editable, ...(actionable.guidance ?? [])].join(', ')}
                      , your project settings and this objective.{' '}
                      {splitting &&
                        profiles.Scout.name +
                          ' (' +
                          connectionFor('Scout') +
                          ') receives the diff and checks. '}
                      {exploring || splitting ? 'Shared time limit' : 'Time limit'} of{' '}
                      {state.timeout} minutes.{' '}
                      {state.target || state.localAgent
                        ? 'Uses your subscription login. No API fallback.'
                        : 'Provider charges may apply.'}
                    </>
                  )}
                </p>
                {exploring && (
                  <p>
                    {actionable.runner
                      ? agent +
                        ' plans shared checks. Each builder plans a demo. Both share one automatic repair.'
                      : 'Compare blind, then approve one, redirect or keep the original.'}
                  </p>
                )}
                {!exploring && !team && !preview && actionable.runner?.kind === 'browser' && (
                  <p>
                    Browser demos use two extra agent calls to plan checks and actions. Slopworks
                    can retry the plan once and request one code repair within the time limit.
                  </p>
                )}
                {(state.reviewer || state.localReviewer) && actionable.runner?.kind !== 'cli' && (
                  <p>
                    {state.reviewer?.agent ??
                      (state.localReviewer === 'adapter'
                        ? 'The local adapter'
                        : state.localReviewer)}{' '}
                    {exploring
                      ? 'will review each verified alternative separately. Findings are advisory.'
                      : 'will review the visual evidence in a separate call.'}
                    {!team &&
                      !exploring &&
                      state.autoVisualRepair &&
                      ' A clear defect can trigger one additional build and review.'}
                  </p>
                )}
                {actionable.runner && (
                  <p>
                    {exploring
                      ? 'Each version runs in a temporary copy against the original.'
                      : 'Slopworks runs the configured ' +
                        actionable.runner.kind +
                        ' scenario on two temporary copies, including the proposed code.'}{' '}
                    {actionable.runner.kind !== 'cli' &&
                      actionable.runner.web &&
                      'Cloudflare installs locked dependencies, builds and serves each version.'}{' '}
                    Review commands in Projects.
                  </p>
                )}
                {full && !preview && (
                  <p>
                    All slots are busy. This objective will start automatically when a slot opens.
                  </p>
                )}
                <div className="end">
                  <Button
                    type="submit"
                    disabled={
                      sending ||
                      (team && !studioSupported) ||
                      (splitting && !canSplit) ||
                      (exploring && (!canExplore || planning)) ||
                      (actionable.repository && state.target?.agent !== 'Claude Code Cloud')
                    }
                  >
                    <Terminal />
                    {editing
                      ? 'Start retry'
                      : preview
                        ? 'Run sample'
                        : full
                          ? 'Queue run'
                          : exploring
                            ? 'Build alternatives'
                            : splitting
                              ? 'Start split'
                              : 'Start run'}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p>This project has an active job or a pending review. Finish it first.</p>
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
