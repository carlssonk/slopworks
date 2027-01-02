import { prerequisite } from './autopilot'
import { Handoff } from './Handoff'
import { InspectView } from './InspectView'
import { Diff } from './Diff'
import { ScenePair } from './ScenePair'
import { VerificationSummary } from './VerificationSummary'
import { reviewEvidence, hasMedia, hasVideo } from './verification'
import { useState, useRef } from 'react'
import {
  GitPullRequestArrow,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeftRight,
  ClipboardList,
  Columns2,
  GitBranch,
  Maximize2,
  Film,
  Play,
  Pause,
  Image as Picture,
  Scan,
  MessageCircle,
  Monitor,
  ShieldCheck,
  Smartphone,
  X,
  CodeXml,
} from 'lucide-react'
import {
  captureUrl,
  projectVersion,
  busy,
  views,
  viewsFor,
  type View,
  type State,
  type Run,
  type Project,
} from './model'
import { Modal, ProjectIcon, labels, ago } from './shared'
import { Recording } from './Recording'
import { RegionPreview } from './RegionPreview'
import { RevisionPicker } from './RevisionPicker'
import { Approval, Feedback, type ReviewAction } from './DecisionDialog'

type Panel = '' | 'approve' | 'reject' | 'feedback' | 'handoff' | 'checks' | 'diff' | 'description'

export function Review({
  initial,
  state,
  revise,
  conversation,
  attach,
  history,
  project,
  locked,
  act,
}: {
  revise: (run: Run) => void
  attach?: import('./ChatWorkspace').AttachMark
  conversation: (id: string) => void
  state: State
  initial: Run
  history: Run[]
  project: Project
  locked: boolean
  act: (candidate: Run, decision: ReviewAction) => Promise<boolean>
}) {
  const [revision, setRevision] = useState(initial.id)
  const run = history.find((item) => item.id === revision) ?? initial
  const latest = history[0]
  const historical = latest.id !== run.id
  const actionable = !historical && run.status === 'review'
  const waiting = prerequisite(run, state.runs)
  const staleSettings = run.imported && run.profileVersion !== projectVersion(project)
  const [panel, setPanel] = useState<Panel>('')
  const closeDecision = () => setPanel('')
  const view = useComparison(run, state.scenes, panel, closeDecision)
  const { scene, evidence, overlay, expand, expanded, controls } = view
  const summary = reviewEvidence(run, scene)
  const {
    manual,
    passed,
    limited,
    scope,
    coverage,
    failed,
    warning,
    changes,
    preview,
    sourceLabel,
    partial,
  } = summary
  const task = state.tasks?.find((t) => t.id === run.task)
  const remote = state.access === 'phone'
  const inProgress = task?.status === 'working' && task.review === run.id && !task.autopilot

  const blocked =
    locked ||
    inProgress ||
    state.runs.some(
      (r) =>
        busy(r) &&
        (r.parent === run.id || (r.project === run.project && r.status === 'publishing')),
    )
  const changeRevision = () => {
    closeDecision()
    revise(run)
  }
  async function submit(action: ReviewAction) {
    if (blocked || !(await act(run, action))) return
    setPanel(action.action === 'feedback' && !remote ? 'handoff' : '')
  }
  const dialog = { run, project, state, blocked, close: closeDecision, submit }
  const toggle = (s: Panel) => {
    expand(undefined)
    setPanel(!expanded && panel === s ? '' : s)
  }
  function viewRevision(next: Run) {
    setRevision(next.id)
    view.changeRevision(next)
  }
  const picker = history.length > 1 && (
    <RevisionPicker history={history} selected={run} onChange={viewRevision} />
  )
  const diff = changes ? (
    <div className="linked-diffs">
      {changes.map((r, i) => (
        <details key={r.id} open={i === 0 || undefined}>
          <summary>
            {r.key} · {r.branch} · {r.candidate?.slice(0, 8)}
          </summary>
          <Diff text={r.diff} />
        </details>
      ))}
    </div>
  ) : (
    <Diff text={run.diff} />
  )
  const actions = (
    <div className="actions">
      {actionable && (
        <>
          {!(remote && staleSettings) && (
            <button
              className="approve"
              disabled={blocked || !!waiting}
              title={waiting}
              onClick={() => (staleSettings ? revise(run) : toggle('approve'))}
            >
              <span className="action-icon">
                {staleSettings ? <GitPullRequestArrow /> : <Check />}
              </span>
              <span className="action-label">{staleSettings ? 'Recheck' : 'Approve'}</span>
            </button>
          )}
          <button
            disabled={blocked || partial}
            onClick={() =>
              toggle(run.changeRequest && !remote && !state.agents?.length ? 'handoff' : 'feedback')
            }
          >
            <span className="action-icon">
              <MessageCircle />
            </span>
            <span className="action-label">Feedback</span>
          </button>

          <button className="reject" disabled={blocked || partial} onClick={() => toggle('reject')}>
            <span className="action-icon">
              <X />
            </span>
            <span className="action-label">Reject</span>
          </button>
        </>
      )}
      <button aria-expanded={panel === 'diff'} onClick={() => toggle('diff')}>
        <span className="action-icon">
          <CodeXml />
        </span>
        <span className="action-label">View diff</span>
      </button>
    </div>
  )
  return (
    <article
      className="review"
      tabIndex={-1}
      aria-label={run.goal}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !overlay && evidence) setPanel('')
      }}
    >
      <div className="post">
        <div className={'viewer ' + view.orientation + '-view'}>
          <div className="review-toolbar">{controls}</div>
          <div className="media">
            <div className="capture" inert={evidence}>
              {view.media
                ? view.inline
                : !evidence && <div className="code-comparison">{diff}</div>}
            </div>
            {evidence && (
              <div className="evidence" key={run.id}>
                <div className="between">
                  <strong>
                    {panel === 'checks' ? 'Checks' : 'Diff'} · v{run.revision}
                  </strong>
                  {panel === 'diff' && (
                    <button
                      className="icon ml-auto"
                      aria-label="Expand diff"
                      onClick={() => expand('diff')}
                    >
                      <Maximize2 />
                    </button>
                  )}
                  <button className="icon" aria-label="Close panel" onClick={() => setPanel('')}>
                    <X />
                  </button>
                </div>

                {panel === 'checks' && (
                  <VerificationSummary
                    run={run}
                    base={preview.base}
                    supplemental={view.supplemental}
                    capture={scene?.id === 'capture'}
                    manual={manual}
                    issues={summary.issues}
                  />
                )}
                {panel === 'diff' && overlay !== 'diff' && diff}
              </div>
            )}
          </div>
          {actions}
        </div>
        <div className="between meta">
          <div className="row identity">
            <ProjectIcon project={project} />
            <div>
              <strong>{project.name}</strong>
              {changes && (
                <span className="repo-badge">
                  {changes.length} {changes.length === 1 ? 'repository' : 'repositories'} ·
                  Previewing {'key' in preview && preview.key}
                </span>
              )}
              <p>
                {sourceLabel} · {ago(run.time)}{' '}
                <span className="branch">
                  {' '}
                  · <GitBranch />
                  {preview.branch}
                </span>
              </p>
            </div>
          </div>
          <div className="revision-tools">
            {picker || <span className="version">v{run.revision}</span>}
            {task && (
              <button
                className="plain"
                aria-label="Open conversation"
                title="Open conversation"
                onClick={() => conversation(task.id)}
              >
                <MessageCircle /> <span>Chat</span>
              </button>
            )}
            {!task && !remote && actionable && !staleSettings && !partial && (
              <button
                className="plain"
                aria-label="Update"
                title="Import a new revision"
                disabled={blocked}
                onClick={() => revise(run)}
              >
                <GitPullRequestArrow size={16} /> <span>Update</span>
              </button>
            )}
          </div>
        </div>
        <Caption
          run={run}
          project={project.name}
          branch={preview.branch}
          waiting={waiting}
          stale={
            actionable && staleSettings
              ? remote
                ? 'Project settings changed. Import a new revision on the Mac.'
                : 'Project settings changed. Import a new revision before releasing.'
              : undefined
          }
          expanded={panel === 'description'}
          open={() => setPanel('description')}
          close={closeDecision}
        />
        {overlay === 'diff' && (
          <Modal large title={'Diff · v' + run.revision} close={() => expand(undefined)}>
            {diff}
          </Modal>
        )}
        {expanded && (
          <Modal title={project.name} large close={() => expand(undefined)}>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {picker}
              {controls}
            </div>
            <InspectView key={view.zoomKey} {...view.inspect} actions={actions}>
              {view.stage}
            </InspectView>
          </Modal>
        )}
        <div className="proof between">
          <button
            className="plain"
            aria-expanded={panel === 'checks'}
            onClick={() => toggle('checks')}
          >
            <span
              className={
                'row functional-label ' + (failed ? 'attention' : warning ? 'caution' : '')
              }
            >
              <ClipboardList />
              Review evidence{warning && ' · ' + warning}
            </span>
            <span className="divider" />
            <span className="row">
              <ShieldCheck />
              {scope}
            </span>
            <ChevronDown />
          </button>
          {historical ? (
            <button
              className="plain latest"
              aria-label={'Back to latest · v' + latest.revision}
              onClick={() => viewRevision(latest)}
            >
              Latest · v{latest.revision} <ChevronRight />
            </button>
          ) : !actionable ? (
            <strong className="decision">{labels[run.status]}</strong>
          ) : (
            <div className="coverage">
              {passed > 0 && (
                <span className="green">
                  {passed} {passed === 1 ? 'check' : 'checks'} passed
                </span>
              )}
              {!run.verification ? (
                <span>Checks unavailable</span>
              ) : (
                !run.verification.observations.length && <span>No automated checks</span>
              )}
              <span className={limited ? 'caution' : ''}>{coverage}</span>
            </div>
          )}
        </div>
      </div>
      {actionable && panel === 'approve' && (
        <Approval {...dialog} revise={changeRevision} summary={summary} />
      )}
      {actionable && (panel === 'feedback' || panel === 'reject') && (
        <Feedback attach={attach} {...dialog} reject={panel === 'reject'} {...view.feedback} />
      )}
      {panel === 'handoff' && run.changeRequest && (
        <Handoff
          run={run}
          cloud={!!state.cloud}
          close={closeDecision}
          revise={changeRevision}
          edit={() => setPanel('feedback')}
        />
      )}
    </article>
  )
}

function Caption({
  run,
  project,
  branch,
  waiting,
  stale,
  expanded,
  open,
  close,
}: {
  run: Run
  project: string
  branch: string
  waiting?: string
  stale?: string
  expanded: boolean
  open: () => void
  close: () => void
}) {
  const description = (
    <>
      <h2>{run.goal}</h2>
      {run.autopilot && (
        <p className="pilot-step">
          Autopilot · Change {run.autopilot.step}
          {waiting && (
            <>
              {' '}
              ·{' '}
              <a onClick={close} href={'#' + run.autopilot.previous}>
                {waiting}
              </a>
            </>
          )}
          {run.autopilot.suggestions && !waiting && (
            <> · Recommended · {run.autopilot.suggestions[0]}</>
          )}
        </p>
      )}
      {stale && <p>{stale}</p>}
      {run.refresh && (
        <p>
          Reverified against {run.branch} · {run.base.slice(0, 8)}
        </p>
      )}
      {run.rerecord && <p>New recording · Same commit</p>}
      {run.changeRequest && (
        <p>
          <b>Requested changes</b> {run.changeRequest.text}
        </p>
      )}
      {run.feedback && (
        <p>
          {run.moment && (
            <b>
              {run.moment.device} · {run.moment.seconds.toFixed(2)}s ·{' '}
            </b>
          )}
          {run.region && <Scan className="mr-1 inline-block" aria-label="Marked screenshot" />}
          <b>Feedback on v{run.revision - 1}</b> <span>{run.feedback}</span>
        </p>
      )}
      {run.reason && (
        <p>
          <b>Reason</b> {run.reason}
        </p>
      )}
    </>
  )
  return (
    <>
      <div className="caption">
        {description}
        <button
          className="icon"
          aria-haspopup="dialog"
          aria-label="View full description"
          onClick={open}
        >
          <ChevronRight />
        </button>
      </div>
      {expanded && (
        <Modal title="Review details" close={close}>
          <p>
            {project} · {branch} · v{run.revision}
          </p>
          {description}
          {run.autopilot?.suggestions && (
            <div className="pilot-suggestions">
              <strong>Agent recommendations</strong>
              <ol>
                {run.autopilot.suggestions.map((task, i) => (
                  <li key={task}>
                    {task}
                    {i === 0 && <b> · Selected</b>}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="grid gap-2 wrap-anywhere">
            {(run.repositories ?? [run]).map((row) => (
              <div key={row.id}>
                <strong>{'key' in row ? row.key : project}</strong>
                <p>
                  {row.branch} · <code>{row.base}</code>
                </p>
                {row.candidate && (
                  <p>
                    {row.source === row.candidate || !row.source ? 'Proposed commit' : row.source} ·{' '}
                    <code>{row.candidate}</code>
                  </p>
                )}
              </div>
            ))}
          </div>
          {run.historyNote && <p className="quote">{run.historyNote}</p>}
          {run.moment && run.parent && (
            <Recording id={run.parent} device={run.moment.device} start={run.moment.seconds} />
          )}
          {run.region && run.parent && (
            <div className="grid gap-2">
              <strong>
                Marked on v{run.revision - 1} · {run.region.device}
              </strong>
              <RegionPreview id={run.parent} device={run.region.device} region={run.region} />
            </div>
          )}
        </Modal>
      )}
    </>
  )
}

function useComparison(run: Run, byRun: State['scenes'], panel: Panel, closePanel: () => void) {
  const media = hasMedia(run)
  const video = hasVideo(run)
  const scenes = byRun?.[run.id] ?? []
  const [selection, setSelection] = useState<string>()
  const scene = selection === undefined ? scenes[0] : scenes.find((s) => s.id === selection)
  const [playing, setPlaying] = useState(false)
  const [chosenMode, setMode] = useState<'Before' | 'After' | 'Compare'>()
  const mode = chosenMode ?? (scene ? 'Compare' : 'After')
  const available = viewsFor(run.recording?.kind)
  const [device, setDevice] = useState<View>(() =>
    available.includes('mobile') && matchMedia('(max-width: 640px)').matches
      ? 'mobile'
      : available[0],
  )
  const [preferVideo, setPlayback] = useState<boolean>()
  const defaultVideo =
    !run.verification?.manual ||
    !!run.verification.navigation?.length ||
    !run.checks?.includes('Captured views are identical')
  const playback = !scene && video && (preferVideo ?? defaultVideo)
  const elapsed = useRef(0)
  const orientation = scene ? 'scene' : device === 'mobile' ? 'mobile' : 'desktop'
  const [split, setSplit] = useState(40)
  const position = mode === 'Before' ? 100 : mode === 'After' ? 0 : split
  const slider = mode === 'Compare' && (
    <input
      aria-label="Comparison position"
      type="range"
      min="0"
      max="100"
      value={split}
      onChange={(e) => setSplit(Number(e.target.value))}
    />
  )
  const evidence = panel === 'checks' || panel === 'diff'
  const [overlay, expand] = useState<'diff' | 'comparison'>()
  const expanded = overlay === 'comparison'
  function changeRevision(next: Run) {
    const views = viewsFor(next.recording?.kind)
    if (!views.includes(device)) setDevice(views[0])
    elapsed.current = 0
    const nextScenes = byRun?.[next.id]
    if (scene || nextScenes?.length) {
      // Preserve the camera when it exists on both revisions. Otherwise open
      // the new revision's default evidence, which may be an app recording.
      setSelection(nextScenes?.find((item) => item.id === scene?.id)?.id)
      setMode(undefined)
      setPlayback(undefined)
    } else if (mode === 'Compare') {
      setPlayback(false)
    } else if (mode === 'Before') {
      setMode('After')
    }
    setPlaying(false)
  }
  function showComparison() {
    if (evidence && !expanded) closePanel()
  }
  const playbackLabel = playback ? 'Compare screenshots' : 'Play recordings'
  const supplemental = scenes.length > 0
  const controls = !media ? (
    <div className="controls row">
      <strong>Code changes</strong>
      <button className="plain" onClick={() => expand('diff')}>
        <Maximize2 /> Expand diff
      </button>
    </div>
  ) : (
    <div className="controls row" data-stills={(video && !playback) || undefined}>
      <div className="seg">
        {(playback
          ? (['Before', 'After'] as const)
          : (['Before', 'Compare', 'After'] as const)
        ).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              showComparison()
              if (mode !== m) elapsed.current = 0
              if (m === 'Compare' && !expanded && window.matchMedia('(max-width: 740px)').matches) {
                expand('comparison')
              }
              setMode(m)
            }}
          >
            {m === 'Compare' && <Columns2 />}
            {m}
          </button>
        ))}
      </div>
      <div className="row devices">
        {scene?.video && (
          <button
            className="icon"
            aria-label={playing ? 'Pause comparison' : 'Play comparison'}
            onClick={() => {
              showComparison()
              setPlaying(!playing)
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
        )}
        {video && !scene && (
          <button
            className="icon"
            aria-label={playbackLabel}
            title={playbackLabel}
            onClick={() => {
              showComparison()
              if (mode === 'Compare') setMode('After')
              setPlayback(!playback)
              elapsed.current = 0
            }}
          >
            {playback ? <Picture /> : <Film />}
          </button>
        )}
        {supplemental || run.recording?.kind === 'game' ? (
          <select
            aria-label={supplemental ? 'Comparison view' : 'Player view'}
            value={scene?.id ?? (supplemental ? 'app:' + device : device)}
            onChange={(e) => {
              const view = available[e.target.selectedIndex - scenes.length]
              if (view) setDevice(view)
              if (supplemental) {
                showComparison()
                setSelection(view ? 'app:' + view : e.target.value)
                setPlaying(false)
                setMode(undefined)
              }
              elapsed.current = 0
            }}
          >
            {scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
            {available.map((view) => (
              <option key={view} value={supplemental ? 'app:' + view : view}>
                {supplemental ? 'Original · ' + view : view === 'host' ? 'Host' : 'Guest'}
              </option>
            ))}
          </select>
        ) : (
          available.length > 1 &&
          available.map((d) => (
            <button
              key={d}
              className="icon"
              aria-label={d === 'desktop' ? 'Desktop' : 'Mobile'}
              aria-pressed={device === d}
              onClick={() => {
                showComparison()
                if (device !== d) elapsed.current = 0
                setDevice(d)
              }}
            >
              {d === 'desktop' ? <Monitor /> : <Smartphone />}
            </button>
          ))
        )}
        {!expanded && (
          <button
            className="icon"
            aria-label="Expand comparison"
            onClick={() => expand('comparison')}
          >
            <Maximize2 />
          </button>
        )}
      </div>
    </div>
  )
  const { width, height } = scene ?? views[device]
  const stage = media && (
    <div className={'stage ' + orientation}>
      {!scene && (device === 'mobile' || !expanded) && (
        <img
          className="backdrop"
          alt=""
          draggable={false}
          src={captureUrl(run.id, device, mode === 'Before' ? 'before' : 'after') + '.png'}
        />
      )}
      <div
        className="viewport"
        style={{
          ...{ '--scene-ratio': scene ? width / height : undefined },
          aspectRatio: width + '/' + height,
        }}
      >
        {scene ? (
          <ScenePair
            key={run.id + scene.id}
            run={run.id}
            scene={scene}
            playing={playing && (expanded || !panel)}
            onFailure={() => setPlaying(false)}
            position={position}
          />
        ) : playback ? (
          <Recording
            id={run.id}
            device={device}
            before={mode === 'Before'}
            onTime={(seconds) => {
              elapsed.current = seconds
            }}
          />
        ) : (
          (['before', 'after'] as const).map((side, i) => (
            <img
              key={run.id + device + side}
              alt={side + ' · ' + device + ' · v' + run.revision + ' · ' + run.goal}
              draggable={false}
              src={captureUrl(run.id, device, side) + '.png'}
              style={{
                clipPath: i === 0 ? 'none' : 'inset(0 0 0 ' + position + '%)',
              }}
            />
          ))
        )}
        {mode === 'Compare' && (
          <>
            <span className="compare-label left-1" hidden={split < 25}>
              Before
            </span>
            <span className="compare-label right-1" hidden={split > 75}>
              After
            </span>
            <span className="wire" style={{ left: split + '%' }}>
              <span>
                <ChevronsLeftRight />
              </span>
            </span>
            {slider}
          </>
        )}
      </div>
    </div>
  )
  return {
    scene,
    media,
    orientation,
    evidence,
    expanded,
    overlay,
    expand,
    controls,
    stage,
    changeRevision,
    supplemental,
    inline: !(scene && expanded) && !(playback && (expanded || panel)) && stage,
    feedback: {
      device: media && !scene ? device : undefined,
      playback,
      start: mode === 'After' ? elapsed.current : 0,
    },
    zoomKey: orientation + String(playback),
    inspect: { zoomable: !scene && !playback, slider },
  }
}
