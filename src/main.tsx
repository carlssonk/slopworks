import { ProjectDropdown } from './ProjectDropdown'
import { Repositories } from './Repositories'
import { inbox, bucket } from './ideaGroups'
import { openAnswer, repoNames, permitted } from './model'
import {
  ChevronsUpDown,
  Layers,
  Brain,
  Palette,
  GitBranch,
  Check,
  ChartNoAxesColumn,
  Settings2,
} from 'lucide-react'
import './projects.css'
import { TaskPage, PlanningHistory, readPlan, savePlan, type Turn } from './Planning'
import { Objective, GoalLength, TaskDescription } from './Objective'
import { PromptCheck, SentPrompts } from './Prompts'
import { LiveOutput } from './LiveOutput'
import { AnswerCard } from './AnswerCard'
import { TaskExtras } from './TaskExtras'
import { offeredLayers, withRequired, type Layer } from './layers'
import {
  ScheduledTasks,
  DiscoveryFields,
  TaskModes,
  ScheduleFields,
  zone,
  type Mode,
  type When,
} from './Autonomy'
import type { Plan } from '../server/autonomy'
import { ProjectMemory, Outcome } from './ProjectMemory'
import { Insights } from './Insights'
import { Ideas } from './Ideas'
import { Preferences, AppliedPreferences } from './Preferences'
import { ClaudeSessions } from './ClaudeCloud'
import { useFeed } from './useFeed'
import { request } from './request'
import { ProjectEditor } from './ProjectEditor'
import { NativeSelect } from './components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  FolderGit2,
  History,
  Inbox,
  Plus,
  House,
  Settings,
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
  exploreGoalLimit,
  goalLimit,
  taskKind,
  supportsDiscovery,
  preferenceExamples,
  atReviewLimit,
  canSubmit,
  projectFull,
  awaitingReview,
  busy,
  queued,
  usingBuilder,
  online,
  type Run,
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
type Page = keyof typeof pages | 'Scheduled' | 'Insights' | 'Ideas'
const ALL_PROJECTS = '*'

function App() {
  const [error, setError] = useState('')
  const { state, refresh } = useFeed(setError)
  const submission = useRef<{ key: string; id: string } | null>(null)
  const [page, setPage] = useState<Page>('Review feed')
  const [reviewed, setReviewed] = useState(false)
  const [selected, setSelected] = useState('')
  const switcher = useRef<HTMLButtonElement>(null)
  const [preferredProject, setProject] = useState(() => {
    try {
      return (
        sessionStorage.getItem('slopworks.project') ??
        localStorage.getItem('slopworks.project') ??
        ''
      )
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
  const [scope, setScope] = useState<string[]>([])
  const [targetVersion, setTargetVersion] = useState('')
  useEffect(() => {
    if (!state) return
    if (preferredProject !== selection) setProject(selection)
    try {
      sessionStorage.setItem('slopworks.project', selection)
      localStorage.setItem('slopworks.project', selection)
    } catch {
      /* storage unavailable */
    }
  }, [selection, preferredProject, !!state])
  const [mode, setMode] = useState<Mode>('objective')
  const [when, setWhen] = useState<When>('now')
  const [previous, setPrevious] = useState<Plan>()
  const [taskId, setTaskId] = useState('')
  const [waitFor, setWaitFor] = useState('')
  const [goal, setGoal] = useState('')
  const [descriptionEdit, setDescriptionEdit] = useState<string>()
  const [refining, setRefining] = useState(false)
  const [target, setTarget] = useState('')
  const [modal, setModal] = useState('')
  const [draftKey, setDraftKey] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [conversation, setConversation] = useState<string>()
  const [extras, setExtras] = useState<Layer[]>([])
  const [message, setMessage] = useState('')
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => {
    if (modal === 'new' && draftKey)
      setUnsaved(
        !savePlan(
          draftKey,
          goal || message || turns.length ? { goal, message, turns, conversation } : null,
        ),
      )
  }, [modal, draftKey, goal, message, turns, conversation])
  const [retryId, setRetryId] = useState('')
  const [sending, setSending] = useState(false)
  const [suggestion, setSuggestion] = useState<string>()
  const [decision, setDecision] = useState<{ run: Run; action: string }>()
  function preferences(id: string, source?: string) {
    setTarget(id)
    setSuggestion(source)
    setNotice('')
    setModal('preferences')
  }
  const [notice, setNotice] = useState('')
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
      if (path === 'runs') {
        // Reuse the key if a response was lost. Editing the request is a new intent.
        const key = JSON.stringify([taskId, body])
        if (submission.current?.key !== key) submission.current = { key, id: crypto.randomUUID() }
        body = { ...body, submissionId: submission.current.id }
      }
      const result = await request(path, body)
      submission.current = null
      if (modal === 'new' && (path === 'runs' || path === 'autonomy')) {
        const archived =
          !turns.length ||
          savePlan('slopworks.history.' + (session ? taskId : result.id), {
            turns,
            message: '',
            goal: taskGoal,
          })
        if (draftKey && archived && mode !== 'wildcard') savePlan(draftKey, null)
      }
      setModal('')
      setNotice(success)
      // The write already succeeded. A failed refresh must never invite a resubmission.
      await refresh().catch(() => setNotice(success + '. The feed will refresh when reconnected.'))
      return true
    } catch (e) {
      setError((e as Error).message)
      if (modal !== 'new') setModal('')
      return false
    } finally {
      setSending(false)
    }
  }
  if (!state) return <p className="initial">{error || 'Opening Slopworks…'}</p>
  const { runs, cloud, preview } = state
  const nativeBuilder = state.capabilities?.workspace === 'native'
  const repositoryBuilder = nativeBuilder || state.capabilities?.workspace === 'snapshot'
  const agent = preview ? 'Sample agent' : (state.agent ?? 'Coding agent')
  const pending = runs.filter(busy)
  const running = pending.filter((r) => !queued(r))
  const waiting = pending.filter(queued).reverse()
  const inScope = (id: string) => !project || id === project
  const activity = project ? runs.filter((r) => r.project === project) : runs
  const inFeed = [...running, ...waiting].filter((r) => inScope(r.project))
  const machine = state.machines?.find((m) => m.id === state.target?.machine)
  const occupied = state.occupiedSlots ?? running.length
  const full =
    occupied >= (state.parallel ?? 1) ||
    !!(machine && running.filter((r) => usingBuilder(r, machine.id)).length >= machine.slots)
  const inspecting = (state.autonomy?.sessions ?? []).flatMap((s) => {
    const finding = s.findings.at(-1)
    return !s.ended && finding?.note === 'Looking for ideas' ? [finding.project] : []
  })
  const locked = (id: string) =>
    inspecting.includes(id) || pending.some((r) => r.project === id && !r.waitFor)
  function status(run: Run): string {
    if (run.status === 'queued' && run.waitFor)
      return (
        'Waiting for approval · ' +
        (runs.find((r) => r.id === run.waitFor)?.goal ?? 'Previous task')
      )
    if (queued(run) && (state!.updating ?? 0) > Date.now()) return 'Queued · Slopworks is updating'
    if (run.phase === 'preflight') return 'Checking original'
    if (run.status === 'building' && run.resume === 'verification') return 'Restoring candidate'
    if (run.visualRepair && run.status === 'building') return 'Repairing visuals'
    if (run.visualRepair && run.status === 'verifying') return 'Checking visual repair'
    if (run.phase === 'investigate') return 'Investigating a question'
    if (run.phase === 'challenge') return 'Challenging result'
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
    (p) => !inspecting.includes(p.id) && canSubmit(state, p) && !atReviewLimit(state, p.id),
  )
  const allProjects = [...projects, ...(state.disconnected ?? [])]
  const choose = (id: string) => allProjects.find((p) => p.id === id)!
  const settingsLocked = (p: (typeof projects)[number]) =>
    p.linked?.length
      ? blocked(p.id)
      : inspecting.includes(p.id) || pending.some((r) => r.project === p.id && r.autonomy)
  const blocked = (id: string) =>
    inspecting.includes(id) ||
    runs.some((r) => r.project === id && (busy(r) || r.status === 'review'))
  const current = selected ? activity.find((r) => r.id === selected) : undefined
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
    : (reviewed ? decisions : reviews).filter((r) => inScope(r.project))
  function showReviewed(value: boolean) {
    setReviewed(value)
    window.scrollTo(0, 0)
  }
  const go = (dest: Page, showHistory = false) => {
    if (modal === 'new') setModal('')
    setPage(dest)
    showReviewed(showHistory)
    setSelected('')
    setError('')
  }
  const taskKinds = new Map(state.autonomy?.plans.map((p) => [p.id, taskKind(p.mode)]))
  const sessionPlans = new Map(state.autonomy?.sessions.map((s) => [s.id, s.plan]))
  const sessionKinds = new Map(state.autonomy?.sessions.map((s) => [s.id, taskKinds.get(s.plan)]))
  const inActivity = page === 'Activity' || page === 'Scheduled' || page === 'Ideas'
  // The task as the open form describes it.
  function taskBody(data: FormData) {
    return {
      project: target,
      waitFor: waitFor || undefined,
      version: targetVersion,
      ...(multi ? { repositories: scope } : {}),
      goal: taskGoal,
      layers: preview ? undefined : extras,
      ...(assisted || (multi && !preview)
        ? {
            conversation: assisted && turns.length ? conversation : undefined,
            evidence: data.get('evidence'),
            screenshot: data.get('screenshot') ?? undefined,
          }
        : {}),
    }
  }
  async function saveExtras(layers: Layer[]) {
    try {
      await request('projects/' + target + '/extras', { extras: layers })
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function newTask(destination = selectedProject, plan?: Plan) {
    if (!destination) {
      setModal(projects.length ? 'taskProject' : 'connect')
      return
    }
    setWaitFor('')
    setPrevious(plan)
    setError('')
    setMode(plan ? (plan.mode ?? 'standing') : 'objective')
    setTaskId(crypto.randomUUID())
    setExtras(offeredLayers(destination.runner?.kind === 'browser', destination.extras ?? []))
    setWhen('now')
    const key =
      !preview && !plan && state!.refinementAvailable && !destination.linked?.length
        ? 'slopworks.draft.' +
          JSON.stringify([
            destination.id,
            destination.version,
            agent,
            ...(cloud ? [machine?.id] : []),
          ])
        : ''
    const saved = key ? readPlan(key) : undefined
    setDraftKey(key)
    setDescriptionEdit(undefined)
    setGoal(plan?.goal ?? saved?.goal ?? '')
    setTurns(saved?.turns ?? [])
    setConversation(saved?.conversation)
    setMessage(saved?.message ?? '')
    window.scrollTo(0, 0)
    setTarget(destination.id)
    setTargetVersion(destination.version ?? destination.id)
    const ids = repoNames(destination).map((repo) => repo.id)
    setScope(
      plan?.repositories && !destination.integration
        ? ids.filter((id) => plan.repositories!.includes(id))
        : ids,
    )
    setModal('new')
  }
  const ambiguous = (p: (typeof projects)[number]) =>
    projects.some((x) => x.id !== p.id && x.name === p.name)
  const projectLabel = (p: (typeof projects)[number]) =>
    ambiguous(p) ? p.name + ' · ' + p.path : p.name
  const activeLabel = selectedProject
    ? projectLabel(selectedProject)
    : canShowAll
      ? 'All projects'
      : 'Choose project'
  const editing = modal === 'editRetry' ? runs.find((r) => r.id === retryId) : undefined
  const publishing = modal === 'retryPublish' ? runs.find((r) => r.id === retryId) : undefined
  const targetProject = projects.find((p) => p.id === target)
  const TaskContainer = editing ? Modal : TaskPage
  const taskModes = !editing && !preview && state.autonomyAvailable
  const canSchedule = !!(taskModes && state.autonomyConnection)
  const canDiscover = canSchedule && !!targetProject && supportsDiscovery(targetProject)
  const objective = !!editing || mode === 'objective'
  const scheduled = !editing && when !== 'now'
  const session = !objective || scheduled
  const invalidTask = (session && !canSchedule) || (!objective && !canDiscover)
  const waitingReview =
    session && (when === 'now' || when === 'available') && awaitingReview(state, target)
  const noSlot = session && when === 'now' && full
  const prerequisites = runs.filter(
    (r) =>
      r.project === target && !r.repositories && !r.waitFor && (busy(r) || r.status === 'review'),
  )
  const queueDirect = !!waitFor || full || !!(targetProject && projectFull(state, targetProject))
  const busyProject = !available.some((p) => p.id === target)
  const actionable = editing
    ? projects.find((p) => p.id === editing.project)
    : (scheduled ? projects : available).find((p) => p.id === target && inScope(target))
  const multi = !!actionable?.linked?.length
  const outdated = !editing && actionable && targetVersion !== (actionable.version ?? actionable.id)
  const validScope =
    !!editing ||
    !objective ||
    !multi ||
    repoNames(actionable!).some((repo) => scope.includes(repo.id) && !repo.readOnly)
  const needsPrompt = objective || mode === 'standing'
  const promptLimit = objective ? goalLimit : exploreGoalLimit
  const assisted = !editing && !preview && !!state.refinementAvailable && !multi
  const planning = assisted && objective
  // Before any discussion, the composer doubles as the direct task request.
  const quick = assisted && !goal && !turns.length
  const taskGoal = quick ? message : goal
  const unsent = planning && !quick && !!message.trim()
  const editingDescription = planning && descriptionEdit !== undefined
  const invalidInput =
    unsent ||
    editingDescription ||
    (!editing && !session && !!waitFor && !prerequisites.some((r) => r.id === waitFor)) ||
    !validScope ||
    (needsPrompt && (!taskGoal.trim() || taskGoal.trim().length > promptLimit))
  function settings(id: string) {
    setTarget(id)
    setModal(choose(id).linked?.length ? 'details' : 'editProject')
  }
  function manage(id: string) {
    setTarget(id)
    setModal('repositories')
  }
  const open = [...reviews, ...runs.filter((r) => openAnswer(r, runs))]
  const pendingCount = (id: string) => open.filter((r) => r.project === id).length
  function switchTo(
    id: string,
    destination: Page = page === 'Projects' || page === 'Agents' ? 'Review feed' : page,
  ) {
    setProject(id)
    setModal('')
    go(destination, reviewed && destination === page)
  }
  async function retry(run: Run, edit?: { goal: string; criteria: string }) {
    if (await send('runs/' + run.id, { action: 'retry', edit }, 'Retry submitted'))
      go('Review feed')
  }
  function viewSession() {
    return (
      <Button size="sm" variant="outline" onClick={() => go('Scheduled')}>
        View session
      </Button>
    )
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
    if (run.autonomy) return viewSession()
    if (run.parent && !runs.some((r) => r.id === run.parent && r.status === 'review'))
      return <p>The original review is closed.</p>
    const blockedBy = locked(run.project)
      ? 'Wait for the current run to finish.'
      : atReviewLimit(state!, run.project, run.parent)
        ? 'Resolve the open review before retrying.'
        : null
    const disabled = sending || !!blockedBy
    return (
      <div className="recovery">
        {run.visualRepair && <p>The original review is still available.</p>}
        <Button size="sm" disabled={disabled} onClick={() => void retry(run)}>
          <RotateCcw size={15} />{' '}
          {run.saved
            ? 'Retry verification'
            : run.refresh
              ? 'Retry update'
              : run.rerecord
                ? 'Retry recording'
                : 'Retry'}
        </Button>
        {!run.refresh && !run.rerecord && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              setRetryId(run.id)
              setTarget(run.project)
              setGoal(run.goal)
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
          <span>Reuses acceptance criteria</span>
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
        locked={sending || inspecting.includes(r.project)}
        act={async (candidate, action, reason, region, moment, saveCheck, reviewMs) => {
          const ok = await send(
            'runs/' + candidate.id,
            {
              action,
              reason,
              region,
              moment,
              saveCheck,
              reviewMs,
            },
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
              setDecision({ run: candidate, action })
            go('Review feed')
          }
          return ok
        }}
      />
    )
  }
  const failures = projects
    .filter((p) => inScope(p.id))
    .map((p) => runs.find((r) => r.project === p.id))
    .filter(
      (r): r is Run =>
        !r?.dismissed && (r?.status === 'failed' || (r?.status === 'review' && !!r.error)),
    )
  const answers = runs.filter((r) => inScope(r.project) && openAnswer(r, runs))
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
          <div className="row wrap">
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
        </ProjectDropdown>
        <nav>
          {(Object.keys(pages) as (keyof typeof pages)[]).map((name) => {
            const Icon = pages[name]
            return (
              <button
                key={name}
                aria-current={
                  modal !== 'new' && (page === name || (name === 'Activity' && inActivity))
                    ? 'page'
                    : undefined
                }
                onClick={() => go(name)}
              >
                <Icon fill={name === 'Review feed' && page === name ? 'currentColor' : 'none'} />
                {name}
                {name === 'Review feed' && (
                  <span className="count">{project ? pendingCount(project) : open.length}</span>
                )}
              </button>
            )
          })}
        </nav>
        <button
          className="create"
          aria-label="New task"
          disabled={modal === 'new'}
          onClick={() => newTask()}
        >
          <Plus />
          <span>New task</span>
        </button>
        <div className="scope-links">
          {!preview && (
            <button
              aria-current={page === 'Insights' ? 'page' : undefined}
              aria-label="Open Insights"
              onClick={() => go('Insights')}
            >
              <ChartNoAxesColumn />
              Insights
            </button>
          )}
          {selectedProject && (
            <button
              onClick={() => settings(selectedProject.id)}
              disabled={settingsLocked(selectedProject)}
            >
              <Settings2 />
              Project settings
            </button>
          )}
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
      {modal !== 'new' && (
        <main className={page === 'Review feed' ? 'feed' : ''}>
          {page === 'Review feed' ? (
            <div className="feed-heading">
              {current ? (
                <button className="plain back" onClick={() => go('Activity')}>
                  <ArrowLeft /> Activity
                </button>
              ) : (
                <>
                  <h1 className="sr-only">Review feed</h1>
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
              <h1>{inActivity ? 'Activity' : page}</h1>
              {inActivity && !preview && (
                <Button variant="outline" onClick={() => go('Insights')}>
                  <ChartNoAxesColumn />
                  Insights
                </Button>
              )}
              {page === 'Insights' && (
                <Button variant="outline" onClick={() => go('Activity')}>
                  <ArrowLeft /> Activity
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
          {error && modal !== 'new' && (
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
              {!reviewed &&
                !current &&
                inspecting.filter(inScope).map((id) => (
                  <section className="card between running" key={id}>
                    <LoaderCircle className="spin" />
                    <span>Inspecting {choose(id).name}</span>
                    {viewSession()}
                  </section>
                ))}
              {!reviewed &&
                !current &&
                inFeed.map((active) => (
                  <section key={active.id} className="card between running">
                    {queued(active) ? <Clock3 /> : <LoaderCircle className="spin" />}
                    <div>
                      <strong>
                        {status(active)} · {choose(active.project).name}
                      </strong>
                      <p>{active.goal}</p>
                      {active.discussion && <p>{active.discussion.at(-1)!.reply}</p>}
                      <ClaudeSessions run={active} latest />
                      {!cloud && !queued(active) && <LiveOutput source={'run/' + active.id} />}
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
                        {queued(active) ? 'Cancel' : 'Stop'}
                      </Button>
                    )}
                  </section>
                ))}
              {!current &&
                !reviewed &&
                answers.map((run) => (
                  <AnswerCard
                    key={run.id}
                    run={run}
                    project={choose(run.project).name}
                    sending={sending}
                    blocked={
                      choose(run.project).disconnected
                        ? 'This project is disconnected.'
                        : run.parent &&
                            !runs.some((r) => r.id === run.parent && r.status === 'review')
                          ? 'The original review is closed.'
                          : run.parent && locked(run.project)
                            ? 'Wait for the current run to finish.'
                            : undefined
                    }
                    reply={(reason) =>
                      send('runs/' + run.id, { action: 'reply', reason }, 'Reply sent')
                    }
                    dismiss={() =>
                      void send(
                        'runs/' + run.id,
                        { action: 'dismiss' },
                        'Reply dismissed. History is in Activity.',
                      )
                    }
                  />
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
                          : 'Last run failed'}{' '}
                        · {choose(latest.project).name}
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
                    {recovery(latest)}
                  </section>
                ))}
              {shown.length > 0 && <Feed>{shown.map(review)}</Feed>}
              {((!inFeed.length &&
                !answers.length &&
                !failures.length &&
                !inspecting.some(inScope)) ||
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
                          : 'Your next change will appear here.'}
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
          {inActivity && state.autonomyAvailable && (
            <div className="feed-tabs mb-4" role="group" aria-label="Activity views">
              {(['Activity', 'Scheduled', 'Ideas'] as const).map((dest) => (
                <button key={dest} aria-pressed={page === dest} onClick={() => go(dest)}>
                  {dest === 'Activity' ? 'Runs' : dest}
                </button>
              ))}
            </div>
          )}
          {page === 'Ideas' && (
            <Ideas
              project={project}
              key={project}
              state={state}
              refresh={refresh}
              open={(id) => {
                go('Review feed')
                setSelected(id ?? '')
              }}
            />
          )}
          {page === 'Scheduled' && (
            <ScheduledTasks
              activeProject={project}
              key={project}
              state={state}
              refresh={refresh}
              reuse={newTask}
              open={(id) => {
                go('Review feed')
                setSelected(id)
              }}
            />
          )}
          {page === 'Insights' && (
            <Insights
              project={project}
              state={state}
              open={(id) => {
                go('Review feed')
                setSelected(id)
              }}
            />
          )}
          {page === 'Activity' && (
            <section className="card list">
              {!activity.length && <p>No activity yet.</p>}
              {activity.map((r) => (
                <div key={r.id}>
                  <div className="between">
                    <strong>{r.goal}</strong>
                    <span className="row">{status(r)}</span>
                  </div>
                  <PlanningHistory
                    id={r.autonomy ? (sessionPlans.get(r.autonomy) ?? r.id) : r.id}
                  />
                  <div className="between">
                    <p>
                      {choose(r.project).name} ·{' '}
                      {r.autonomy
                        ? (sessionKinds.get(r.autonomy) ?? 'Session')
                        : r.refresh
                          ? 'Review update'
                          : r.provider}{' '}
                      · v{r.revision}
                      {r.delivered &&
                        ' · Ready in ' + Math.round((r.delivered - r.time) / 1000) + 's'}
                      {r.challenge && ' · Challenge ' + r.challenge.verdict}
                      {r.reviewMs !== undefined &&
                        ' · ~' + Math.max(1, Math.round(r.reviewMs / 1000)) + 's active review'}
                      {r.attempt ? ' · Attempt ' + r.attempt : ''} · {ago(r.time)}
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
                  <ClaudeSessions run={r} />
                  {!preview && r.status === 'approved' && r.provider !== 'Sample' && (
                    <Outcome run={r} refresh={refresh} />
                  )}
                  {r.visualRepair && (
                    <p>
                      Visual repair · {r.visualRepair.view} · {r.visualRepair.kind}
                    </p>
                  )}
                  {(r.error || r.answer || r.reason || r.feedback) && (
                    <p className="quote">{r.error || r.answer || r.reason || r.feedback}</p>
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
                  {!cloud && r.provider !== 'Sample' && <SentPrompts run={r.id} />}
                  {recovery(r)}
                </div>
              ))}
            </section>
          )}
          {page === 'Projects' && (
            <div className="project-index">
              {!projects.length && <p>Connect a repository to create your first project.</p>}
              {projects.map((p) => {
                const active = pending.find((r) => r.project === p.id)
                const ideas = inbox(state, p.id).filter(
                  (g) => bucket(g.first.idea) === 'Open',
                ).length
                const n = pendingCount(p.id)
                const locked = blocked(p.id)
                return (
                  <section className="project-line" key={p.id}>
                    <button
                      className="project-overview"
                      onClick={() => switchTo(p.id)}
                      title="Open feed"
                    >
                      <ProjectIcon project={p} />
                      <span className="project-label">
                        <strong>{projectLabel(p)}</strong>
                        <span>
                          {n ? n + ' awaiting review' : 'All caught up'} · {ideas}{' '}
                          {ideas === 1 ? 'idea' : 'ideas'}
                        </span>
                      </span>
                      <span className={'health ' + (active ? 'active' : '')}>
                        {active
                          ? status(active)
                          : inspecting.includes(p.id)
                            ? 'Inspecting'
                            : 'Idle'}
                      </span>
                      <ChevronRight size={16} />
                    </button>
                    <div className="project-tools">
                      <button
                        title="Manage repositories"
                        disabled={locked || !!preview}
                        onClick={() => manage(p.id)}
                      >
                        <GitBranch size={15} />
                        {repoNames(p).length} {p.linked?.length ? 'repositories' : 'repository'}
                      </button>
                      <div className="row">
                        {!preview && (
                          <>
                            <button
                              title="Project memory"
                              aria-label="Project memory"
                              onClick={() => {
                                setTarget(p.id)
                                setModal('memory')
                              }}
                            >
                              <Brain size={16} />
                            </button>
                            {p.runner?.kind !== 'cli' && (
                              <button
                                title="Visual preferences"
                                aria-label="Visual preferences"
                                onClick={() => preferences(p.id)}
                              >
                                <Palette size={16} />
                              </button>
                            )}
                          </>
                        )}
                        <button disabled={settingsLocked(p)} onClick={() => settings(p.id)}>
                          <Settings2 size={16} />
                          Edit settings
                        </button>
                      </div>
                    </div>
                    {locked && <p>Finish pending runs and reviews to manage repositories.</p>}
                    {p.instructions && <p className="project-note">{p.instructions}</p>}
                  </section>
                )
              })}
            </div>
          )}
          {page === 'Agents' && (
            <Agents
              refresh={refresh}
              state={state}
              send={send}
              sending={sending}
              request={request}
            />
          )}
        </main>
      )}
      {modal === 'taskProject' && (
        <Modal title="Choose a project for this task" close={() => setModal('')}>
          <div className="project-menu">
            {projects.map((p) => (
              <button key={p.id} aria-label={projectLabel(p)} onClick={() => newTask(p)}>
                <ProjectIcon project={p} />
                <strong>{projectLabel(p)}</strong>
                {inspecting.includes(p.id) || !canSubmit(state, p) ? (
                  <span>Busy</span>
                ) : atReviewLimit(state, p.id) ? (
                  <span>Task limit reached</span>
                ) : null}
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {(modal === 'repositories' || modal === 'details') &&
        projects.some((p) => p.id === target) && (
          <Repositories
            settings={modal === 'details'}
            state={state}
            project={choose(target)}
            refresh={refresh}
            close={() => setModal('')}
          />
        )}
      {modal === 'memory' && (
        <ProjectMemory
          project={choose(target)}
          state={state}
          refresh={refresh}
          close={() => setModal('')}
          open={(id) => {
            if (!inScope(target)) setProject(target)
            setModal('')
            go('Review feed')
            setSelected(id)
          }}
        />
      )}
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
        </Modal>
      )}
      {(modal === 'connect' || modal === 'editProject') && (
        <ProjectEditor
          state={state}
          project={modal === 'editProject' ? choose(target) : undefined}
          close={() => setModal('')}
          manage={
            !preview && modal === 'editProject' && !blocked(target)
              ? () => manage(target)
              : undefined
          }
          disconnect={
            modal === 'editProject' && !blocked(target) ? () => setModal('disconnect') : undefined
          }
          saved={async (saved) => {
            await refresh()
            setNotice(modal === 'connect' ? 'Project connected' : 'Project settings saved')
            setModal('')
            if (modal === 'connect') switchTo(saved.id, 'Projects')
          }}
        />
      )}
      {publishing && (
        <Modal title="Retry publication?" close={() => setModal('')}>
          {publishing.repositories ? (
            <div className="joint-review">
              <p>
                Slopworks will check every selected branch in{' '}
                <b>{choose(publishing.project).name}</b> and apply any remaining commits in order.
              </p>
              {publishing.repositories
                .filter((r) => r.candidate)
                .map((r) => (
                  <div key={r.id}>
                    <strong>
                      {r.key} · {r.branch}
                    </strong>
                    <code>
                      {r.published ? 'Applied · ' : ''}
                      {r.base.slice(0, 8)} → {r.candidate!.slice(0, 8)}
                    </code>
                  </div>
                ))}
            </div>
          ) : (
            <p>
              Slopworks will check <b>{choose(publishing.project).name}</b> on{' '}
              <b>{publishing.branch}</b> before pushing the reviewed commit{' '}
              <code>{publishing?.candidate?.slice(0, 8)}</code>. If it’s already published,
              Slopworks will mark it approved. If the branch moved elsewhere, publication will stop.
            </p>
          )}
          {publishing.saveRegression && <p>Keep the regression check you selected on approval.</p>}
          <div className="end">
            <Button variant="outline" onClick={() => setModal('')}>
              Cancel
            </Button>
            <Button
              disabled={
                sending ||
                !publishing?.candidate ||
                locked(publishing.project) ||
                publishing.status !== 'review' ||
                !publishing.error
              }
              onClick={async () => {
                if (
                  await send(
                    'runs/' + publishing.id,
                    {
                      action: 'approve',
                      saveCheck: !!publishing.saveRegression,
                    },
                    'Publication checked.',
                  )
                )
                  go('Review feed')
              }}
            >
              Check and publish
            </Button>
          </div>
        </Modal>
      )}
      {(modal === 'new' || editing) && (
        <TaskContainer title={editing ? 'Edit & retry' : 'New task'} close={() => setModal('')}>
          <form
            className="gap-3"
            onSubmit={async (e) => {
              e.preventDefault()
              if (
                outdated ||
                !actionable ||
                invalidTask ||
                invalidInput ||
                waitingReview ||
                noSlot ||
                refining ||
                sending
              )
                return
              const data = new FormData(e.currentTarget)
              if (editing) {
                await retry(editing, {
                  goal,
                  criteria: editing.criteria,
                })
                return
              }
              if (session) {
                if (objective && data.has('screenshot')) {
                  setError(
                    'Screenshots are tied to the current revision. Uncheck sharing or choose Start now.',
                  )
                  return
                }
                const settings = {
                  id: taskId,
                  mode,
                  connection: state.autonomyConnection,
                  projects: [{ id: target, version: targetVersion }],
                  when,
                  zone,
                  at: data.get('at') ?? '',
                  ...(objective
                    ? {
                        goal: taskGoal,
                        evidence: data.get('evidence') || undefined,
                        repositories: multi ? scope : undefined,
                      }
                    : {
                        goal: mode === 'standing' ? taskGoal : undefined,
                        avoid: data.get('avoid'),
                        minutes: Number(data.get('minutes')),
                      }),
                }
                if (
                  await send(
                    'autonomy',
                    { action: 'create', settings },
                    scheduled ? 'Task scheduled' : 'Session started',
                  )
                )
                  go('Scheduled')
                return
              }
              if (await send('runs', taskBody(data), 'Task submitted')) go('Review feed')
            }}
          >
            {actionable && assisted && (
              <Objective
                hosted={!!cloud}
                checkout={state.capabilities?.planning === 'checkout'}
                key={[taskId, target, actionable.version, agent].join('/')}
                project={actionable}
                guidanceVersion={[
                  state.memory?.[target]?.version,
                  state.preferences?.[target]?.version,
                ].join('/')}
                agent={agent}
                active={objective}
                turns={turns}
                setTurns={setTurns}
                conversation={conversation}
                setConversation={setConversation}
                message={message}
                setMessage={setMessage}
                saved={!!draftKey && !unsaved}
                goal={taskGoal}
                quick={quick}
                locked={!!editingDescription || sending}
                replace={(text) => {
                  setGoal(text)
                  setMessage('')
                }}
                initialEvidence={previous?.evidence}
                pending={setRefining}
              />
            )}
            <div className={editing ? 'grid gap-3' : 'task-settings'}>
              {unsaved && draftKey && (
                <p role="alert">Browser storage unavailable. This draft won’t be saved.</p>
              )}
              {targetProject && (
                <div className="objective-project">
                  <ProjectIcon project={targetProject} />
                  <strong>{projectLabel(targetProject)}</strong>
                </div>
              )}
              {!targetProject ? (
                <p role="alert">
                  This project is no longer connected. Close this form and start a new task.
                </p>
              ) : actionable ? (
                <>
                  {planning ? (
                    <TaskDescription
                      text={taskGoal}
                      discussed={!!turns.length}
                      edit={descriptionEdit}
                      setEdit={setDescriptionEdit}
                      disabled={refining || sending || !!unsent}
                      save={(text) => {
                        if (quick) setMessage(text)
                        else setGoal(text)
                        setDescriptionEdit(undefined)
                      }}
                    />
                  ) : (
                    <fieldset className="task-fields" hidden={!needsPrompt} disabled={!needsPrompt}>
                      <label>
                        {editing ? 'What should change?' : 'What would you like to accomplish?'}
                        <Textarea
                          name="goal"
                          value={taskGoal}
                          onChange={(e) =>
                            quick ? setMessage(e.target.value) : setGoal(e.target.value)
                          }
                          autoFocus={!assisted}
                          required
                          placeholder="Describe what you want built or improved."
                        />
                      </label>
                      <GoalLength text={taskGoal} limit={promptLimit} />
                    </fieldset>
                  )}
                  {taskModes && (
                    <TaskModes
                      mode={mode}
                      disabled={refining || sending || !!editingDescription || !!unsent}
                      change={(value) => {
                        setMode(value)
                        setError('')
                      }}
                    />
                  )}
                  {outdated && (
                    <p role="alert">
                      Project permissions changed. Reopen this task to review the current scope.
                    </p>
                  )}
                  {invalidTask && (
                    <p role="alert">
                      {!canSchedule
                        ? 'Choose Codex or Claude Code in Agents, or configure a builder with planning support.'
                        : 'Explore and Autopilot require a linked project or a browser project.'}
                    </p>
                  )}
                  {previous?.projects.some(
                    (old) =>
                      old.id === actionable.id &&
                      permitted(
                        actionable,
                        objective ? scope.map((id) => ({ id })) : undefined,
                      ).some((f) => !old.files.includes(f)),
                  ) && (
                    <p role="status">
                      This task includes files outside the previous selection. Check the scope
                      before starting.
                    </p>
                  )}
                  <fieldset className="task-fields" hidden={!objective} disabled={!objective}>
                    {multi && !editing && (
                      <details className="objective-options">
                        <summary>
                          {scope.length} of {repoNames(actionable).length} repositories selected
                        </summary>
                        <div className="profile-files">
                          {repoNames(actionable).map((repo) => (
                            <label key={repo.id}>
                              <input
                                type="checkbox"
                                disabled={!!actionable.integration}
                                checked={scope.includes(repo.id)}
                                onChange={(e) =>
                                  setScope(
                                    e.target.checked
                                      ? [...scope, repo.id]
                                      : scope.filter((id) => id !== repo.id),
                                  )
                                }
                              />
                              {repo.key} · {repo.readOnly ? 'Read only' : 'Read & write'}
                            </label>
                          ))}
                          {actionable.integration && (
                            <p>The integration check requires all repositories.</p>
                          )}
                        </div>
                      </details>
                    )}
                    {!validScope && <p role="alert">Select at least one writable repository.</p>}
                    {multi && !editing && !preview && (
                      <details className="objective-options">
                        <summary>Add evidence</summary>
                        <label>
                          Notes or logs
                          <Textarea
                            name="evidence"
                            defaultValue={previous?.evidence}
                            maxLength={6000}
                            placeholder="Remove sensitive information before sharing."
                          />
                        </label>
                      </details>
                    )}
                    {!preview &&
                      extras.includes('guidance') &&
                      actionable.runner?.kind !== 'cli' && (
                        <AppliedPreferences
                          upcoming
                          rules={state.preferences?.[actionable.id]?.rules.map((r) => r.text)}
                        />
                      )}
                    {editing?.feedback && <p className="quote">{editing.feedback}</p>}
                    {!editing && !preview && !session && (
                      <TaskExtras
                        value={extras}
                        change={(value) => setExtras(withRequired(value))}
                        browser={actionable.runner?.kind === 'browser'}
                        saved={actionable.extras ?? []}
                        save={(layers) => void saveExtras(layers)}
                      />
                    )}
                    {!editing && !preview && !session && !cloud && nativeBuilder && (
                      <PromptCheck
                        key={[target, targetVersion, conversation, taskGoal, scope].join()}
                        agent={agent}
                        disabled={!taskGoal.trim() || invalidInput}
                        body={taskBody}
                      />
                    )}
                    <details className="objective-options">
                      <summary>{agent} · Access, checks and usage</summary>
                      <div>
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
                          ) : nativeBuilder ? (
                            <>
                              {state.cloud && !state.target ? 'Managed Codex' : agent} can use all
                              tracked files in{' '}
                              {multi ? 'the selected repositories' : 'this repository'} and run
                              commands with the runner’s file and network access. Only use trusted
                              projects.{' '}
                              {state.target || state.localAgent
                                ? 'Uses your subscription login. No API fallback.'
                                : 'Provider charges may apply.'}
                            </>
                          ) : actionable.repository && !repositoryBuilder ? (
                            'Select a native builder or update the paired runner in Agents.'
                          ) : (
                            <>
                              {agent} {assisted ? 'can use' : 'receives'}{' '}
                              {multi
                                ? permitted(actionable).length +
                                  ' approved files across the project, limited to your selected repositories'
                                : actionable.repository
                                  ? 'a repository snapshot for local execution'
                                  : actionable.editable.length > 12
                                    ? 'relevant files from the ' +
                                      actionable.editable.length +
                                      ' editable sources and your approved context'
                                    : [
                                        ...actionable.editable,
                                        ...(actionable.guidance ?? []),
                                        ...(actionable.contextFiles ?? []),
                                      ].join(', ')}
                              , your project settings and this prompt.{' '}
                              {state.target || state.localAgent
                                ? 'Uses your subscription login. No API fallback.'
                                : 'Provider charges may apply.'}
                            </>
                          )}
                        </p>
                        {!session && extras.includes('criteria') && (
                          <p>
                            Acceptance criteria use a planning call and, for automated demos, a
                            second call to plan actions. Slopworks can retry the plan once within
                            the time limit.
                          </p>
                        )}
                        {!session &&
                          (state.reviewer || state.localReviewer) &&
                          actionable.runner?.kind !== 'cli' && (
                            <p>
                              {state.reviewer?.agent ??
                                (state.localReviewer === 'adapter'
                                  ? 'The local adapter'
                                  : state.localReviewer)}{' '}
                              will review the visual evidence in a separate call.{' '}
                              {!multi &&
                                state.autoVisualRepair &&
                                ' A clear defect can trigger one additional build and review.'}
                            </p>
                          )}
                        {actionable.runner && (
                          <p>
                            Slopworks checks the original and the proposed change in separate
                            temporary copies after the build. You can review the change even if a
                            check fails.{' '}
                            {actionable.runner.kind !== 'cli' &&
                              actionable.runner.web &&
                              'Cloudflare installs locked dependencies, builds and serves each version.'}{' '}
                            Review commands in Projects.
                          </p>
                        )}
                      </div>
                    </details>
                  </fieldset>
                  {canDiscover && (
                    <DiscoveryFields mode={mode} project={actionable} previous={previous} />
                  )}
                  {canSchedule && !invalidTask && (
                    <ScheduleFields
                      busy={busyProject}
                      state={state}
                      mode={mode}
                      when={when}
                      change={(value) => {
                        setWhen(value)
                        setError('')
                      }}
                      previous={previous}
                    />
                  )}
                  {error && !editing && <p role="alert">{error}</p>}
                  {waitingReview ? (
                    <p role="status">
                      This project has a pending review. Finish it first or choose Once or Daily for
                      a later start.
                    </p>
                  ) : noSlot ? (
                    <p role="status">
                      All slots are busy. Choose When a slot opens or schedule a later start.
                    </p>
                  ) : null}
                  {!editing &&
                    !session &&
                    !preview &&
                    !multi &&
                    (prerequisites.length > 0 || waitFor) && (
                      <label>
                        Start task
                        <NativeSelect
                          aria-label="Task dependency"
                          value={waitFor}
                          onChange={(e) => setWaitFor(e.target.value)}
                        >
                          <option value="">Independently, as soon as a slot opens</option>
                          {waitFor && !prerequisites.some((r) => r.id === waitFor) && (
                            <option value={waitFor} disabled>
                              Task no longer available
                            </option>
                          )}
                          {prerequisites.map((r) => (
                            <option key={r.id} value={r.id}>
                              After approval · {r.goal.slice(0, 100)}
                              {r.goal.length > 100 ? '…' : ''}
                            </option>
                          ))}
                        </NativeSelect>
                        {waitFor && (
                          <span>
                            If the selected task is rejected, cancelled or fails, this task will be
                            cancelled.
                          </span>
                        )}
                      </label>
                    )}
                  {queueDirect && !waitFor && !preview && !session && (
                    <p>
                      This task will start automatically when a project and runner slot are
                      available.
                    </p>
                  )}
                  {!invalidTask && (
                    <div className="end">
                      {planning && (
                        <div className="planning-tip">
                          {unsent ? (
                            <>
                              Send your follow-up or{' '}
                              <button
                                type="button"
                                className="plain"
                                onClick={() => setMessage('')}
                                disabled={refining}
                              >
                                discard it
                              </button>{' '}
                              before starting.
                            </>
                          ) : editingDescription ? (
                            'Save or cancel your edits before starting.'
                          ) : quick && !scheduled && !queueDirect ? (
                            'Press Enter to chat or choose Start task to build directly.'
                          ) : taskGoal.trim() ? (
                            'This task will use the description above.'
                          ) : (
                            'Describe a change in chat to draft a task.'
                          )}
                        </div>
                      )}
                      <Button
                        type="submit"
                        disabled={
                          sending ||
                          outdated ||
                          waitingReview ||
                          noSlot ||
                          invalidInput ||
                          refining ||
                          (actionable.repository && !repositoryBuilder)
                        }
                      >
                        <Terminal />
                        {editing
                          ? 'Start retry'
                          : preview
                            ? 'Run sample'
                            : scheduled
                              ? when === 'available'
                                ? 'Queue task'
                                : when === 'daily'
                                  ? 'Schedule daily task'
                                  : 'Schedule task'
                              : queueDirect && objective
                                ? 'Queue task'
                                : 'Start task'}
                        {!editing && !preview && projects.length > 1
                          ? ' in ' + actionable.name
                          : ''}
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p>
                    This project is reserved or has five open tasks. Finish a review, cancel a
                    queued task or choose another project.
                  </p>
                  <div className="end">
                    {canSchedule && (
                      <Button variant="outline" type="button" onClick={() => setWhen('once')}>
                        Schedule for later
                      </Button>
                    )}
                    {projects.length > 1 && (
                      <Button
                        variant="outline"
                        type="button"
                        onClick={() => {
                          if (!project) return setModal('taskProject')
                          switcher.current?.scrollIntoView({ block: 'nearest' })
                          switcher.current?.click()
                        }}
                      >
                        {project ? 'Switch project' : 'Choose another project'}
                      </Button>
                    )}
                    <Button
                      type="button"
                      onClick={() => {
                        setModal('')
                        go('Review feed')
                      }}
                    >
                      Review change
                    </Button>
                  </div>
                </>
              )}
            </div>
          </form>
        </TaskContainer>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
