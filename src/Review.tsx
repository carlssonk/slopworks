import { prerequisite } from './autopilot'
import { Handoff } from './Handoff'
import { GitPullRequestArrow } from 'lucide-react'
import { busy, agentNames, terminalEnabled, type Agent } from './model'
import { checksFailed, visibilityOnly } from './verification'
import { InspectView } from './InspectView'
import { Diff } from './Diff'
import { ScenePair } from './ScenePair'
import { VerificationSummary } from './VerificationSummary'
import { hasMedia, hasVideo, concerns, finding } from './verification'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { request } from './request'
import { useState, useRef, useEffect } from 'react'
import {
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
  views,
  viewsFor,
  type View,
  type State,
  type Moment,
  type Run,
  type Project,
  type Region,
} from './model'
import { Modal, ProjectIcon, labels, ago } from './shared'
import { Recording } from './Recording'
import { RegionPreview } from './RegionPreview'
import { RevisionPicker } from './RevisionPicker'
export function Review({
  initial,
  state,
  revise,
  conversation,
  history,
  project,
  locked,
  act,
}: {
  revise: (run: Run) => void
  conversation: (id: string) => void
  state: State
  initial: Run
  history: Run[]
  project: Project
  locked: boolean
  act: (
    candidate: Run,
    action: string,
    reason?: string,
    region?: Region,
    moment?: Moment,
    saveCheck?: boolean,
    agent?: Agent,
  ) => Promise<boolean>
}) {
  const [revision, setRevision] = useState(initial.id)
  const root = history.find((item) => item.id === revision) ?? initial
  const run = root
  const manual = visibilityOnly(run.feature)
  const media = hasMedia(run)
  const video = hasVideo(run)
  const issues = run.verification ? concerns(run.verification) : []
  const regressions = issues.filter((r) => finding(r) === 'New failure').length
  const failed = issues.filter((row) => row.after?.status === 'failed').length
  const warning = regressions
    ? regressions + ' new failure' + (regressions === 1 ? '' : 's')
    : failed
      ? failed + ' failed'
      : issues.length
        ? issues.length + ' to review'
        : ''
  const selectors = new Set(
    run.feature?.steps.flatMap((step) =>
      'visible' in step && manual.has(step.test - 1) ? [step.visible] : [],
    ),
  )
  const article = useRef<HTMLElement>(null)
  const latest = history[0]
  const historical = latest.id !== root.id
  const actionable = !historical && root.status === 'review'
  const waiting = prerequisite(run, state.runs)
  const staleSettings = run.imported && run.profileVersion !== (project.version ?? project.id)
  const siblings = state.runs.filter(
    (r) =>
      r.id !== root.id &&
      r.project === root.project &&
      r.status === 'review' &&
      (!run.autopilot || run.autopilot.id !== r.autopilot?.id),
  )
  const scenes = state.scenes?.[run.id]
  const [selection, setSelection] = useState<string>()
  const scene = selection === undefined ? scenes?.[0] : scenes?.find((s) => s.id === selection)
  const [playing, setPlaying] = useState(false)
  const [chosenMode, setMode] = useState<string>()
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
  const [cue, setCue] = useState(0)
  const [moment, setMoment] = useState<Moment>()
  const orientation = scene ? 'scene' : device === 'mobile' ? 'mobile' : 'desktop'
  const viewLabel = device[0].toUpperCase() + device.slice(1)
  const [split, setSplit] = useState(40)
  const [panel, setPanel] = useState('')
  const changes = run.repositories?.filter((r) => r.candidate)
  const surface = changes?.find((r) => r.id === run.previewRepo)
  const source = surface?.source ?? run.source
  const sourceLabel = source === run.candidate ? source?.slice(0, 8) : (source ?? run.provider)
  const partial = changes?.some((r) => r.published)
  const evidence = panel === 'checks' || panel === 'diff'
  const [fullDiff, setFullDiff] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [reason, setReason] = useState('')
  const [region, setRegion] = useState<Region>()
  const task = state.tasks?.find((t) => t.id === run.task)
  const remote = state.access === 'phone'
  const [recipient, setRecipient] = useState<Agent | ''>()
  const agent = recipient ?? (task?.review === run.id ? task.agent : state.agents?.[0])
  const inProgress = task?.status === 'working' && task.review === run.id && !task.autopilot

  const blocked = () =>
    locked ||
    inProgress ||
    state.runs.some(
      (r) =>
        busy(r) &&
        (r.parent === run.id || (r.project === run.project && r.status === 'publishing')),
    )
  const redirect = panel === 'redirect'
  function closeDecision() {
    setPanel('')
    setReason('')
    setRecipient(undefined)
    setRegion(undefined)
    setMoment(undefined)
  }
  const feedback = panel === 'redirect' || panel === 'reject'
  const [branch, setBranch] = useState<{ head?: string; error?: string; changed?: string[] }>({})
  const checkHead = actionable && panel === 'approve'
  useEffect(() => {
    setBranch({})
    if (!checkHead) return
    const controller = new AbortController()
    request('runs/' + run.id + '/head', undefined, controller.signal)
      .then(({ head, changed }) => {
        if (!controller.signal.aborted) setBranch({ head, changed })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setBranch({ error: e.message })
      })
    return () => controller.abort()
  }, [checkHead, run.id])
  const checking = checkHead && !branch.head
  const published = checkHead && branch.head && branch.head === run.candidate
  const moved =
    checkHead && branch.head && !published && (!!branch.changed?.length || branch.head !== run.base)
  const needsFeedback = feedback && !moved && !published
  const risk = run.repository
    ? 'Repository'
    : run.recording?.kind === 'game'
      ? 'Seed ' + run.recording.seed
      : run.recording?.kind === 'cli'
        ? 'CLI'
        : run.recording
          ? 'Browser app'
          : run.diff?.split('\n').some((line) => /^\+\+\+ b\/.+\.html$/.test(line))
            ? 'Markup changed'
            : 'CSS only'
  const toggle = (s: string) => {
    setExpanded(false)
    setPanel(!expanded && panel === s ? '' : s)
  }
  function viewRevision(id: string) {
    setRevision(id)
    if (!viewsFor(history.find((h) => h.id === id)?.recording?.kind).includes(device))
      setDevice(viewsFor(history.find((h) => h.id === id)?.recording?.kind)[0])
    elapsed.current = 0
    const nextScenes = state.scenes?.[id]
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
  const picker = history.length > 1 && (
    <RevisionPicker history={history} selected={root} onChange={viewRevision} />
  )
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
              <a onClick={() => setPanel('')} href={'#' + run.autopilot.previous}>
                {waiting}
              </a>
            </>
          )}
          {run.autopilot.suggestions && !waiting && (
            <> · Recommended · {run.autopilot.suggestions[0]}</>
          )}
        </p>
      )}
      {actionable && staleSettings && (
        <p>Project settings changed. Import a new revision before releasing.</p>
      )}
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
  const passed =
    run.verification?.observations.filter((row) => row.after?.status === 'passed').length ?? 0
  const limited =
    !media || !!run.verification?.manual || !!manual.size || (!scene && !run.feature && !video)
  const coverage = !media
    ? 'No visual comparison'
    : run.verification?.manual
      ? 'Manual review needed'
      : manual.size
        ? 'Check by eye'
        : scene
          ? 'Matched scene · ' + scene.label
          : run.feature
            ? 'Feature demo in After'
            : video
              ? 'Inspect recording'
              : 'Interactions untested'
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
          <button
            className="approve"
            disabled={blocked() || !!waiting}
            title={waiting}
            onClick={() => (staleSettings ? revise(run) : toggle('approve'))}
          >
            <span className="action-icon">
              {staleSettings ? <GitPullRequestArrow /> : <Check />}
            </span>
            <span className="action-label">{staleSettings ? 'Recheck' : 'Approve'}</span>
          </button>
          <button
            disabled={blocked() || partial}
            onClick={() => {
              setCue(mode === 'After' ? elapsed.current : 0)
              if (run.changeRequest && (remote || state.agents?.length)) {
                const note = run.changeRequest
                setReason(note.text)
                setRegion(note.region)
                setMoment(note.moment)
                setCue(note.moment?.seconds ?? 0)
                if (note.region || note.moment) {
                  setSelection('')
                  setDevice((note.region ?? note.moment)!.device)
                  setPlayback(!!note.moment)
                }
              } else if (run.changeRequest) {
                toggle('handoff')
                return
              }
              toggle('redirect')
            }}
          >
            <span className="action-icon">
              <MessageCircle />
            </span>
            <span className="action-label">Feedback</span>
          </button>

          <button
            className="reject"
            disabled={blocked() || partial}
            onClick={() => toggle('reject')}
          >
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
  const controls = !media ? (
    <div className="controls row">
      <strong>Code changes</strong>
      <button className="plain" onClick={() => setFullDiff(true)}>
        <Maximize2 /> Expand diff
      </button>
    </div>
  ) : (
    <div className="controls row" data-stills={(video && !playback) || undefined}>
      <div className="seg">
        {(playback ? ['Before', 'After'] : ['Before', 'Compare', 'After']).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              if (mode !== m) elapsed.current = 0
              if (m === 'Compare' && !expanded && window.matchMedia('(max-width: 740px)').matches) {
                setExpanded(true)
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
              if (evidence && !expanded) setPanel('')
              setPlaying(!playing)
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
        )}
        {video && !scene && (
          <button
            className="icon"
            aria-label={playback ? 'Compare screenshots' : 'Play recordings'}
            title={playback ? 'Compare screenshots' : 'Play recordings'}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              if (mode === 'Compare') setMode('After')
              setPlayback(!playback)
              elapsed.current = 0
            }}
          >
            {playback ? <Picture /> : <Film />}
          </button>
        )}
        {scenes?.length ? (
          <select
            aria-label="Comparison view"
            value={scene?.id ?? 'app:' + device}
            onChange={(e) => {
              if (evidence && !expanded) setPanel('')
              const value = e.target.value
              if (value.startsWith('app:')) setDevice(value.slice(4) as View)
              setSelection(value)
              setPlaying(false)
              setMode(undefined)
              elapsed.current = 0
            }}
          >
            {scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
            {available.map((d) => (
              <option key={d} value={'app:' + d}>
                Original · {d}
              </option>
            ))}
          </select>
        ) : run.recording?.kind === 'game' ? (
          <select
            aria-label="Player view"
            value={device}
            onChange={(e) => {
              setDevice(e.target.value as View)
              elapsed.current = 0
            }}
          >
            <option value="host">Host</option>
            <option value="guest">Guest</option>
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
                if (evidence && !expanded) setPanel('')
                if (device !== d) elapsed.current = 0
                setDevice(d)
              }}
            >
              {d === 'desktop' ? <Monitor /> : <Smartphone />}
            </button>
          ))
        )}
        {!expanded && (
          <button className="icon" aria-label="Expand comparison" onClick={() => setExpanded(true)}>
            <Maximize2 />
          </button>
        )}
      </div>
    </div>
  )
  const comparison = !media ? (
    <div className="code-comparison">{diff}</div>
  ) : (
    <div className={'stage ' + orientation}>
      {!scene && (device === 'mobile' || !expanded) && (
        <img
          className="backdrop"
          alt=""
          draggable={false}
          src={
            './api/media/' +
            run.id +
            '/' +
            device +
            '-' +
            (mode === 'Before' ? 'before' : 'after') +
            '.png'
          }
        />
      )}
      <div
        className="viewport"
        style={{
          ...{ '--scene-ratio': scene ? scene.width / scene.height : undefined },
          aspectRatio: (scene ?? views[device]).width + '/' + (scene ?? views[device]).height,
        }}
      >
        {scene ? (
          <ScenePair
            key={run.id + scene.id}
            run={run.id}
            scene={scene}
            playing={playing && (expanded || !panel)}
            onFailure={() => setPlaying(false)}
            position={mode === 'Before' ? 100 : mode === 'After' ? 0 : split}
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
          ['before', 'after'].map((side, i) => (
            <img
              key={run.id + device + side}
              alt={side + ' · ' + device + ' · v' + run.revision + ' · ' + run.goal}
              draggable={false}
              src={'./api/media/' + run.id + '/' + device + '-' + side + '.png'}
              style={{
                clipPath:
                  i === 0
                    ? 'none'
                    : 'inset(0 0 0 ' +
                      (mode === 'Before' ? 100 : mode === 'After' ? 0 : split) +
                      '%)',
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
            <input
              aria-label="Comparison position"
              type="range"
              min="0"
              max="100"
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
            />
          </>
        )}
      </div>
    </div>
  )
  return (
    <article
      ref={article}
      className="review"
      tabIndex={-1}
      aria-label={run.goal}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !expanded && !fullDiff && evidence) setPanel('')
      }}
    >
      <div className="post">
        <div className={'viewer ' + orientation + '-view'}>
          {controls}
          <div className="media">
            <div className="capture" inert={evidence}>
              {(media || !evidence) &&
                !(scene && expanded) &&
                !(playback && (expanded || evidence || panel)) &&
                comparison}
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
                      onClick={() => setFullDiff(true)}
                    >
                      <Maximize2 />
                    </button>
                  )}
                  <button className="icon" aria-label="Close panel" onClick={() => setPanel('')}>
                    <X />
                  </button>
                </div>

                {panel === 'checks' && (
                  <section className="details" tabIndex={0}>
                    <VerificationSummary run={run} />
                    {!!scenes?.length && (
                      <p>
                        {scene?.id === 'capture'
                          ? 'The agent supplied these screenshots. Check the viewpoint and timing. '
                          : 'Supplemental scenes compare the same view on both commits. '}
                        Automated checks and attached frames refer to the original app captures.
                      </p>
                    )}
                    {run.goal.length > 135 && (
                      <details>
                        <summary>Full description</summary>
                        <p className="whitespace-pre-wrap wrap-anywhere">{run.goal}</p>
                      </details>
                    )}
                    {run.proof && run.proof.kind !== 'browser' && (
                      <details>
                        <summary>Owner check · {run.proof.kind}</summary>
                        <pre className="whitespace-pre-wrap wrap-anywhere">
                          {JSON.stringify(run.proof, null, 2)}
                        </pre>
                      </details>
                    )}
                    {manual.size > 0 && (
                      <div className="manual-proof">
                        <strong>Check by eye</strong>
                        <p>
                          {selectors.size === 1 ? (
                            <>
                              The demo only confirmed that <code>{[...selectors][0]}</code> was
                              visible.
                            </>
                          ) : (
                            'The demo only confirmed that the target elements were visible.'
                          )}{' '}
                          Compare the before and after views to judge the result.
                        </p>
                        <ul>
                          {Array.from(manual, (i) => {
                            const item = run.feature!.requirements[i]
                            return (
                              <li key={i}>
                                {item.view ? item.view + ' only · ' : ''}
                                {item.label}
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )}
                    {run.builderReport && (
                      <details>
                        <summary>Original agent notes · self-reported</summary>
                        <p className="break-words whitespace-pre-wrap">
                          {run.builderReport.observation}
                        </p>
                        {run.builderReport.commands.length > 0 && (
                          <ul className="list-disc pl-5 break-words">
                            {run.builderReport.commands.map((command, i) => (
                              <li key={i}>{command}</li>
                            ))}
                          </ul>
                        )}
                      </details>
                    )}
                    {run.feature && (
                      <>
                        <strong>Demo goals · After</strong>
                        {run.feature.requirements.map(({ label, view }, i) =>
                          manual.has(i) ? null : (
                            <div className="row" key={i}>
                              {view ? view + ' only · ' : ''}
                              {label}
                            </div>
                          ),
                        )}
                        <details>
                          <summary>Demo steps</summary>
                          <ol className="list-decimal pl-5">
                            {run.feature.steps.map((step, i) => (
                              <li key={i}>
                                <code>
                                  {Object.entries(step)
                                    .map(([k, v]) => k + ' ' + v)
                                    .join(' · ')}
                                </code>
                              </li>
                            ))}
                          </ol>
                        </details>
                      </>
                    )}
                    <details>
                      <summary>Review details</summary>
                      {run.checks?.map((c, i) => (
                        <div key={i}>{c}</div>
                      ))}
                    </details>
                    <code>
                      {(surface?.base ?? run.base).slice(0, 8)} → {run.candidate?.slice(0, 8)}
                    </code>
                  </section>
                )}
                {panel === 'diff' && !fullDiff && diff}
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
                  Previewing {surface?.key}
                </span>
              )}
              <p>
                {run.provider === 'Sample' ? 'Sample project' : sourceLabel} · {ago(run.time)}{' '}
                <span className="branch">
                  {' '}
                  · <GitBranch />
                  {surface?.branch ?? run.branch}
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
                <MessageCircle /> <span>Task</span>
              </button>
            )}
            {!task && !remote && actionable && !staleSettings && !partial && (
              <button
                className="plain"
                aria-label="Update"
                title="Import a new revision"
                disabled={blocked()}
                onClick={() => revise(run)}
              >
                <GitPullRequestArrow size={16} /> <span>Update</span>
              </button>
            )}
          </div>
        </div>
        <div className="caption">
          {description}
          <button
            className="icon"
            aria-haspopup="dialog"
            aria-label="View full description"
            onClick={() => setPanel('description')}
          >
            <ChevronRight />
          </button>
        </div>
        {panel === 'description' && (
          <Modal title="Review details" close={() => setPanel('')}>
            <p>
              {project.name} · {surface?.branch ?? run.branch} · v{run.revision}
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
                  <strong>{'key' in row ? row.key : project.name}</strong>
                  <p>
                    {row.branch} · <code>{row.base}</code>
                  </p>
                  {row.candidate && (
                    <p>
                      {row.source === row.candidate || !row.source ? 'Proposed commit' : row.source}{' '}
                      · <code>{row.candidate}</code>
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
        {fullDiff && (
          <Modal large title={'Diff · v' + run.revision} close={() => setFullDiff(false)}>
            {diff}
          </Modal>
        )}
        {expanded && (
          <Modal title={project.name} large close={() => setExpanded(false)}>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {picker}
              {controls}
            </div>
            <InspectView
              key={orientation + String(playback)}
              zoomable={!scene && !playback}
              actions={actions}
              slider={
                mode === 'Compare' && (
                  <input
                    type="range"
                    min="0"
                    max="100"
                    aria-label="Comparison position"
                    value={split}
                    onChange={(e) => setSplit(Number(e.target.value))}
                  />
                )
              }
            >
              {comparison}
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
              {run.verification?.manual
                ? 'Manual review'
                : manual.size
                  ? 'Check by eye'
                  : media
                    ? risk
                    : run.verification?.observations.length
                      ? 'Code'
                      : 'Diff only'}
            </span>
            <ChevronDown />
          </button>
          {historical ? (
            <button
              className="plain latest"
              aria-label={'Back to latest · v' + latest.revision}
              onClick={() => viewRevision(latest.id)}
            >
              Latest · v{latest.revision} <ChevronRight />
            </button>
          ) : !actionable ? (
            <strong className="decision">{labels[root.status]}</strong>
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
      {(panel === 'approve' || feedback) && actionable && (
        <Modal
          title={
            checking
              ? 'Checking branch'
              : moved
                ? 'Branch changed'
                : published
                  ? 'Change already applied'
                  : feedback
                    ? panel === 'redirect'
                      ? 'Request changes'
                      : 'Reject this change'
                    : 'Approve change?'
          }
          close={closeDecision}
        >
          <form
            className={redirect && !checking && needsFeedback ? 'redirect-form' : undefined}
            onSubmit={async (e) => {
              e.preventDefault()

              if (checking || blocked()) return
              if (moved) {
                closeDecision()
                revise(run)
                return
              }
              const accepted = await act(
                run,
                redirect ? 'feedback' : panel,
                needsFeedback ? reason : undefined,
                redirect && needsFeedback ? region : undefined,
                redirect && needsFeedback ? moment : undefined,
                new FormData(e.currentTarget).has('saveCheck') || undefined,
                redirect && agent ? agent : undefined,
              )
              if (accepted) {
                closeDecision()
                if (redirect && !agent && !remote) setPanel('handoff')
              }
            }}
          >
            {!checking && !moved && panel === 'approve' && !changes && siblings.length > 0 && (
              <>
                <p>Other open changes may need a rebase and a new review after release.</p>
              </>
            )}
            {checking ? (
              branch.error ? (
                <p role="alert">{branch.error}</p>
              ) : (
                <p role="status">Checking {changes ? 'repositories' : run.branch}…</p>
              )
            ) : moved ? (
              <>
                <p>
                  {changes ? (
                    'Updated repositories · ' + branch.changed?.join(', ')
                  ) : (
                    <>
                      <b>{run.branch}</b> moved from <code>{run.base.slice(0, 8)}</code> to{' '}
                      <code>{branch.head!.slice(0, 8)}</code> since this review was recorded.
                    </>
                  )}
                </p>
                <p>
                  Rebase your branch outside Slopworks and submit the updated revision. This review
                  stays open until the replacement is ready.
                </p>
              </>
            ) : published ? (
              <p>
                {changes ? (
                  'All changed repositories already point to the reviewed commits.'
                ) : (
                  <>
                    <b>{run.branch}</b> already points to this exact commit.
                  </>
                )}{' '}
                Confirm to mark the review approved.
              </p>
            ) : feedback ? (
              <>
                {redirect && playback && (
                  <div className="region-editor">
                    <div className="between">
                      <strong>
                        {viewLabel} · After · v{run.revision}
                      </strong>
                      <button
                        className="plain"
                        type="button"
                        onClick={() =>
                          setMoment(
                            moment ? undefined : { device, seconds: Number(cue.toFixed(2)) },
                          )
                        }
                      >
                        {moment ? 'Remove frame' : 'Attach frame'}
                      </button>
                    </div>
                    <Recording id={run.id} device={device} start={cue} onTime={setCue} />
                    <p>
                      {moment
                        ? 'Attached frame at ' + moment.seconds.toFixed(2) + 's'
                        : 'Pause to attach a frame · ' + cue.toFixed(2) + 's'}
                    </p>
                  </div>
                )}
                {redirect && media && !scene && !playback && (
                  <div className="region-editor">
                    <div className="between">
                      <strong>
                        {viewLabel} · After · v{run.revision}
                      </strong>
                      {region && (
                        <button
                          type="button"
                          className="plain"
                          onClick={() => setRegion(undefined)}
                        >
                          Clear selection
                        </button>
                      )}
                    </div>
                    <RegionPreview
                      id={run.id}
                      device={device}
                      region={region}
                      onChange={setRegion}
                    />
                    <p aria-live="polite">
                      {region
                        ? `Selected ${region.width} × ${region.height} px at (${region.x}, ${region.y})`
                        : 'Tap or drag to mark an area (optional).'}
                    </p>
                  </div>
                )}
                <label>
                  {redirect ? 'What should change?' : 'Reason for rejection (optional)'}
                  <Textarea
                    autoFocus={!redirect}
                    required={redirect}
                    value={reason}
                    maxLength={1200}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={
                      panel === 'redirect'
                        ? 'Keep the layout, but…'
                        : 'Your feedback stays in Activity.'
                    }
                  />
                </label>
                {redirect && !!state.agents?.length && (
                  <label className="feedback-agent">
                    Recipient
                    <select
                      value={agent ?? ''}
                      onChange={(e) => setRecipient(e.target.value as Agent | '')}
                    >
                      {state.agents
                        .filter((a) => task?.review !== run.id || a === task.agent)
                        .map((a) => (
                          <option key={a} value={a}>
                            {agentNames[a]}
                            {(task?.review === run.id
                              ? task.terminal
                              : terminalEnabled(state, project)) && ' · Terminal'}
                          </option>
                        ))}
                      <option value="">Save feedback only</option>
                    </select>
                  </label>
                )}
                {redirect && !state.agents?.length && !remote && (
                  <p>
                    {state.cloud
                      ? 'Save feedback here, then copy it to your coding tool. You can import the next commit with Update.'
                      : 'Copy the saved feedback to your coding tool. It includes the command to send back a revision.'}
                  </p>
                )}
              </>
            ) : (
              <>
                {changes ? (
                  <div className="joint-review">
                    <p>
                      {project.github ? 'Publish to GitHub' : 'Merge locally'} in the order below.
                      Each repository is updated separately. If a step fails, retry approval to
                      finish the remaining repositories.
                    </p>
                    {changes.map((r) => (
                      <div key={r.id}>
                        <strong>
                          {r.key} · {r.branch}
                          {r.commitCount && r.commitCount > 1
                            ? ' · ' + r.commitCount + ' commits'
                            : ''}
                        </strong>
                        <code>
                          {r.published ? 'Applied · ' : ''}
                          {r.base.slice(0, 8)} → {r.candidate?.slice(0, 8)}
                        </code>
                        {r.verification && (
                          <small>{r.verification.observations.length} observations</small>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>
                    Fast-forward <b>{project.name}</b> on <b>{run.branch}</b> to the exact commit
                    shown here.{' '}
                    {run.commitCount && run.commitCount > 1 && (
                      <>
                        <b>All {run.commitCount} commits</b> will land together. The diff shows
                        their combined changes.{' '}
                      </>
                    )}
                    {project.github
                      ? 'An isolated job will push this commit to GitHub. Repository automations may run.'
                      : 'This changes files locally and does not push.'}
                  </p>
                )}
                {limited && !run.verification?.manual && !manual.size && (
                  <p className="caution">{coverage}</p>
                )}
                {!run.verification && <p>Check results unavailable.</p>}
                {issues.length > 0 && (
                  <div role="alert" className="attention">
                    <strong>Review before approving</strong>
                    {issues.map((row, i) => (
                      <p key={i}>
                        {finding(row)} · {row.label}
                      </p>
                    ))}
                  </div>
                )}
                {run.verification?.manual && (
                  <p>
                    <b>Manual review</b> · {run.verification.manual}
                  </p>
                )}
                {run.verification && !run.verification.observations.length && (
                  <p>No automated checks ran.</p>
                )}
                {manual.size > 0 && (
                  <p>
                    <b>Check by eye</b> ·{' '}
                    {manual.size === 1 ? 'One requirement has' : manual.size + ' requirements have'}{' '}
                    only a visibility check. Inspect the result in both views before approving.
                  </p>
                )}
                {!checksFailed(run.verification) &&
                  !changes &&
                  (run.feature || run.proof) &&
                  (project.regressions?.length ?? 0) < 8 && (
                    <div className="profile-files">
                      <label>
                        <input type="checkbox" name="saveCheck" />
                        Save this {run.feature ? 'demo' : 'example'} as a regression check on future
                        reviews
                      </label>
                    </div>
                  )}
                {run.repository && (
                  <p>Check the diff for added and deleted files before publishing.</p>
                )}
                {!changes && (
                  <div className="grid gap-2 wrap-anywhere">
                    <code>{project.path}</code>
                    <p>
                      {run.branch} · {run.base.slice(0, 8)} → <code>{run.candidate}</code>
                    </p>
                  </div>
                )}
              </>
            )}
            <div className="end">
              <Button variant="outline" type="button" onClick={closeDecision}>
                Cancel
              </Button>
              {!checking && !(remote && moved) && (
                <Button
                  type="submit"
                  disabled={blocked() || (needsFeedback && redirect && !reason.trim())}
                >
                  {moved
                    ? 'Import revision'
                    : published
                      ? 'Confirm approval'
                      : panel === 'redirect'
                        ? agent
                          ? 'Send to ' + agentNames[agent]
                          : 'Save feedback'
                        : panel === 'reject'
                          ? 'Reject change'
                          : changes
                            ? changes.some((r) => r.published)
                              ? 'Finish publication'
                              : changes.length > 1
                                ? 'Approve all'
                                : project.github
                                  ? 'Publish to GitHub'
                                  : 'Merge locally'
                            : project.github
                              ? 'Publish to GitHub'
                              : 'Merge locally'}
                </Button>
              )}
            </div>
          </form>
        </Modal>
      )}

      {panel === 'handoff' && run.changeRequest && (
        <Handoff
          run={run}
          cloud={!!state.cloud}
          close={closeDecision}
          revise={() => {
            closeDecision()
            revise(run)
          }}
          edit={() => {
            const note = run.changeRequest!
            setRegion(note.region)
            setMoment(note.moment)
            setReason(note.text)
            setCue(note.moment?.seconds ?? 0)
            if (note.region || note.moment) {
              setSelection('')
              setDevice((note.region ?? note.moment)!.device)
              setPlayback(!!note.moment)
            }
            setPanel('redirect')
          }}
        />
      )}
    </article>
  )
}
