import { SentPrompts } from './Prompts'
import { Discussion } from './AnswerCard'
import { ScenePair } from './ScenePair'
import { blocksDecision } from './model'
import { VerificationSummary } from './VerificationSummary'
import { hasMedia, hasVideo, concerns, finding } from './verification'
import { effortSummary, visibilityOnly } from './effort'
import { OpinionPanel, useSecondOpinion } from './SecondOpinion'
import { useReviewTime } from './reviewTime'
import { AppliedPreferences } from './Preferences'
import { VisualBadge, VisualDetails } from './VisualReview'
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
  autonomyTitle,
  taskKind,
  viewsFor,
  type View,
  type State,
  type Moment,
  type Run,
  type Project,
  type Region,
} from './model'
import { Modal, ProjectIcon, labels, ago, IdeaGuidance } from './shared'
import { Recording } from './Recording'
import { RegionPreview } from './RegionPreview'
import { RevisionPicker } from './RevisionPicker'
export function Review({
  initial,
  state,
  preview,
  agent,
  history,
  project,
  locked,
  act,
}: {
  preview?: boolean
  agent: string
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
    reviewMs?: number,
  ) => Promise<boolean>
}) {
  const [revision, setRevision] = useState(initial.id)
  const root = history.find((item) => item.id === revision) ?? initial
  const run = root
  const opinion = useSecondOpinion(run, state)
  const manual = visibilityOnly(run.feature)
  const media = hasMedia(run)
  const video = hasVideo(run)
  const issues = run.verification ? concerns(run.verification) : []
  const regressions = issues.filter((r) => finding(r) === 'New failure').length
  const warning = regressions
    ? regressions + ' new failure' + (regressions === 1 ? '' : 's')
    : issues.length
      ? issues.length + ' to review'
      : ''
  const selectors = new Set(
    run.feature?.steps.flatMap((step) =>
      'visible' in step && manual.has(step.test - 1) ? [step.visible] : [],
    ),
  )
  const effort = effortSummary(run)
  const session = run.autonomy
    ? state.autonomy?.sessions.find((s) => s.id === run.autonomy)
    : undefined
  const plan = session && state.autonomy?.plans.find((p) => p.id === session.plan)
  const idea = session?.findings
    .find((f) => f.project === run.project)
    ?.ideas.find((i) => i.run === run.id)
  const article = useRef<HTMLElement>(null)
  const latest = history[0]
  const historical = latest.id !== root.id
  const actionable = !historical && root.status === 'review'
  const siblings = state.runs.filter(
    (r) => r.id !== root.id && r.project === root.project && r.status === 'review',
  )
  const reviewTime = useReviewTime(
    article,
    !preview && initial.status === 'review' ? initial.id : undefined,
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
  const partial = changes?.some((r) => r.published)
  const evidence = panel === 'checks' || panel === 'diff'
  const [expanded, setExpanded] = useState(false)
  const [reason, setReason] = useState('')
  const [region, setRegion] = useState<Region>()
  const blocked = (action: string) =>
    locked || state.runs.some((r) => r.project === run.project && blocksDecision(r, action))
  const redirect = panel === 'redirect'
  function closeDecision() {
    setPanel('')
    setReason('')
    setRegion(undefined)
    setMoment(undefined)
  }
  const feedback = panel === 'redirect' || panel === 'reject'
  const [branch, setBranch] = useState<{ head?: string; error?: string; changed?: string[] }>({})
  const checkHead = actionable && (panel === 'approve' || redirect)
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
  const toggle = (s: string) => setPanel(panel === s ? '' : s)
  function viewRevision(id: string) {
    setRevision(id)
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
      {actionable &&
        run.profileVersion &&
        run.profileVersion !== (project.version ?? project.id) && (
          <p>
            Project settings changed since this task started. Approval checks current file
            permissions.
          </p>
        )}
      {root.refreshIssue && <p role="alert">Update blocked · {root.refreshIssue}</p>}
      {root.refreshPending && <p>Waiting to check the latest approved version.</p>}
      {run.refresh && (
        <p>
          Reverified against {run.branch} · {run.base.slice(0, 8)}
        </p>
      )}
      {run.rerecord && <p>New recording · Same commit</p>}
      {run.visualRepair && (
        <p>
          Visual repair · {run.visualRepair.view} · {run.visualRepair.kind}
        </p>
      )}
      {run.feedback && !run.rerecord && !run.visualRepair && (
        <p>
          {run.moment && (
            <b>
              {run.moment.device} · {run.moment.seconds.toFixed(2)}s
            </b>
          )}
          {run.region && <Scan className="mr-1 inline-block" aria-label="Marked screenshot" />}
          <b>v{run.revision} request</b> <span>{run.feedback}</span>
        </p>
      )}
      <Discussion run={run} />
      {run.reason && (
        <p>
          <b>Reason</b> {run.reason}
        </p>
      )}
    </>
  )
  const controls = !media ? (
    <div className="controls row">
      <strong>Code changes</strong>
      <span>Diff · v{run.revision}</span>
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
    <pre tabIndex={0} className="code-comparison">
      {run.diff}
    </pre>
  ) : (
    <div className={'stage ' + orientation}>
      {!scene && (device === 'mobile' || !expanded) && (
        <img
          className="backdrop"
          alt=""
          draggable={false}
          src={
            '/api/media/' +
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
              src={'/api/media/' + run.id + '/' + device + '-' + side + '.png'}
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
        if (e.key === 'Escape' && !expanded && evidence) setPanel('')
      }}
    >
      <div className="post">
        <div className={'viewer ' + orientation + '-view'}>
          {controls}
          <div className="media">
            <div className="capture" inert={evidence}>
              {!(scene && expanded) && !(playback && (expanded || evidence || panel)) && comparison}
            </div>
            {evidence && (
              <div className="evidence" key={run.id}>
                <div className="between">
                  <strong>
                    {panel === 'checks' ? 'Checks' : 'Diff'} · v{run.revision}
                  </strong>
                  <button className="icon" aria-label="Close panel" onClick={() => setPanel('')}>
                    <X />
                  </button>
                </div>

                {panel === 'checks' && (
                  <section className="details" tabIndex={0}>
                    <VerificationSummary run={run} />
                    {run.sceneModule && (
                      <details>
                        <summary>Agent-proposed scene</summary>
                        <p>
                          This script sets up the view for human review. It is separate from the
                          proposed changes and independent checks.
                        </p>
                        <pre className="whitespace-pre-wrap wrap-anywhere">{run.sceneModule}</pre>
                      </details>
                    )}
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
                        <summary>Full prompt</summary>
                        <p className="whitespace-pre-wrap wrap-anywhere">{run.goal}</p>
                      </details>
                    )}
                    {run.proof && (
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
                    {effort && (
                      <p>
                        <b>Auto effort</b> · {effort}
                      </p>
                    )}
                    {!preview && state.pendingOpinions && (
                      <OpinionPanel
                        run={run}
                        opinion={opinion}
                        actionable={actionable}
                        locked={blocked('redirect')}
                        revise={(text) => {
                          setCue(mode === 'After' ? elapsed.current : 0)
                          setReason(text)
                          setPanel('redirect')
                        }}
                      />
                    )}
                    {run.screenshots && (
                      <p>The builder received the original desktop and mobile screenshots.</p>
                    )}
                    {run.investigated && (
                      <p>One read-only investigation requested by the builder.</p>
                    )}
                    {run.challenge && (
                      <div className="quote">
                        <strong>Independent challenge · {run.challenge.verdict}</strong>
                        {run.screenshots && run.challenge.verdict !== 'unavailable' && (
                          <p>
                            Compared verified before and after screenshots on desktop and mobile.
                          </p>
                        )}
                        <p>{run.challenge.finding}</p>
                        <p>{run.challenge.check}</p>
                      </div>
                    )}
                    {!!run.dependsOn?.length && (
                      <details>
                        <summary>
                          Based on {run.base.slice(0, 8)} · {run.dependsOn.length} prior approvals
                        </summary>
                        {run.dependsOn.map((id) => (
                          <p key={id}>{state.runs.find((r) => r.id === id)?.goal ?? id}</p>
                        ))}
                      </details>
                    )}
                    {run.idea && (
                      <div className="quote">
                        <strong>From Ideas · source rechecked</strong>
                        <p>
                          {run.idea.file} · {run.idea.quote}
                        </p>
                        <p>
                          Found on {run.idea.base.slice(0, 8)} · verified on {run.base.slice(0, 8)}
                        </p>
                      </div>
                    )}
                    {idea && (
                      <div className="grid gap-2 text-sm wrap-anywhere">
                        <strong>
                          {taskKind(plan?.mode)} ·{' '}
                          {plan?.mode === 'wildcard' ? 'Source evidence' : autonomyTitle(plan)}
                        </strong>
                        <IdeaGuidance idea={idea} />
                        <p>{idea.evidence}</p>
                        {plan?.mode === 'wildcard' && (
                          <code>
                            {idea.file} · {idea.quote}
                          </code>
                        )}
                        <p>
                          {plan?.mode === 'wildcard' && <strong>Expected benefit · </strong>}
                          {idea.benefit}
                        </p>
                        <p>Expected · {idea.test}</p>
                      </div>
                    )}
                    {run.visual && (
                      <>
                        <VisualDetails run={run} />
                      </>
                    )}
                    <AppliedPreferences rules={run.preferences} />
                    {!!run.memory?.length && (
                      <details>
                        <summary>Project memory used · {run.memory.length}</summary>
                        <ul className="list-disc pl-5 text-sm">
                          {run.memory.map((text) => (
                            <li key={text}>{text}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {run.builderReport && (
                      <details>
                        <summary>
                          {run.layers
                            ? 'Agent’s closing message'
                            : run.native
                              ? 'Agent test notes'
                              : 'Claude’s test notes'}{' '}
                          · self-reported
                        </summary>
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
                    {!state.cloud && !preview && run.provider !== 'Sample' && (
                      <SentPrompts key={run.id} run={run.id} />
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
                        {run.repaired && <p>Demo completed after one repair.</p>}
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
                    {!run.feature &&
                      actionable &&
                      !run.repositories &&
                      !preview &&
                      run.recording?.kind === 'browser' && (
                        <>
                          <Button
                            variant="outline"
                            type="button"
                            disabled={blocked('redirect')}
                            onClick={async () => {
                              if (
                                await act(
                                  run,
                                  'rerecord',
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  reviewTime.read(),
                                )
                              )
                                reviewTime.reset()
                            }}
                          >
                            <Film />
                            Record feature demo
                          </Button>
                          <p>
                            Uses {agent} to verify this commit in a new revision. No code changes.
                            {run.verification?.manual &&
                              ' Browser demos can check controls and text, but cannot verify the appearance of a canvas.'}
                          </p>
                        </>
                      )}
                    <details>
                      <summary>Run details</summary>
                      {run.checks?.map((c, i) => (
                        <div key={i}>{c}</div>
                      ))}
                    </details>
                    <code>
                      {(surface?.base ?? run.base).slice(0, 8)} → {run.candidate?.slice(0, 8)}
                    </code>
                  </section>
                )}
                {panel === 'diff' &&
                  (changes ? (
                    <div className="linked-diffs">
                      {changes.map((r, i) => (
                        <details key={r.id} open={i === 0 || undefined}>
                          <summary>
                            {r.key} · {r.branch} · {r.candidate?.slice(0, 8)}
                          </summary>
                          <pre tabIndex={0}>{r.diff}</pre>
                        </details>
                      ))}
                    </div>
                  ) : (
                    <pre tabIndex={0}>{run.diff}</pre>
                  ))}
              </div>
            )}
          </div>
          <div className="actions">
            {actionable && (
              <>
                <button
                  className="approve"
                  disabled={blocked('approve')}
                  onClick={() => toggle('approve')}
                >
                  <span className="action-icon">
                    <Check />
                  </span>
                  <span className="action-label">Approve</span>
                </button>
                <button
                  disabled={blocked('redirect') || partial}
                  onClick={() => {
                    setCue(mode === 'After' ? elapsed.current : 0)
                    toggle('redirect')
                  }}
                >
                  <span className="action-icon">
                    <MessageCircle />
                  </span>
                  <span className="action-label">Redirect</span>
                </button>
                <button
                  className="reject"
                  disabled={blocked('reject') || partial}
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
                {run.autonomy ? (
                  <button
                    type="button"
                    className="plain source-summary"
                    aria-expanded={panel === 'checks'}
                    onClick={() => toggle('checks')}
                  >
                    {taskKind(plan?.mode)} · {run.provider}
                  </button>
                ) : run.provider === 'Sample' ? (
                  'Sample project'
                ) : (
                  run.provider
                )}{' '}
                · {ago(run.time)}{' '}
                <span className="branch">
                  {' '}
                  · <GitBranch />
                  {surface?.branch ?? run.branch}
                </span>
              </p>
            </div>
          </div>
          {picker || <span className="version">v{run.revision}</span>}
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
        {expanded && (
          <Modal title={project.name} large close={() => setExpanded(false)}>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {picker}
              {controls}
            </div>
            {comparison}
          </Modal>
        )}
        <div className="proof between">
          <button
            className="plain"
            aria-expanded={panel === 'checks'}
            onClick={() => toggle('checks')}
          >
            <span className={'row functional-label ' + (warning ? 'attention' : '')}>
              <ClipboardList />
              Review evidence{warning && ' · ' + warning}
            </span>
            <span className="divider" />
            <span className={run.visual ? 'row visual-context' : 'row'}>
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
            {run.visual && (
              <>
                <span className="divider" />
                <span className="visual-result">
                  <VisualBadge review={run.visual} />
                </span>
              </>
            )}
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
            <p className="limit">
              {!media
                ? 'No visual comparison.'
                : scene
                  ? 'Matched scene · ' + scene.label
                  : run.verification?.manual
                    ? 'App capture only · Check the requested change manually.'
                    : run.feature
                      ? 'Feature demo in After.'
                      : run.recording
                        ? 'Review the captured behavior.'
                        : 'Screenshots only. Interactions untested.'}
            </p>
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
                      ? 'Request a revision'
                      : 'Reject this change'
                    : 'Approve change?'
          }
          close={closeDecision}
        >
          <form
            className={redirect && !checking && needsFeedback ? 'redirect-form' : undefined}
            onSubmit={async (e) => {
              e.preventDefault()
              if (checking || blocked(moved ? 'refresh' : panel)) return
              const accepted = await act(
                run,
                moved ? 'refresh' : published ? 'approve' : panel,
                needsFeedback ? reason : undefined,
                redirect && needsFeedback ? region : undefined,
                redirect && needsFeedback ? moment : undefined,
                new FormData(e.currentTarget).has('saveCheck') || undefined,
                reviewTime.read(),
              )
              if (accepted) reviewTime.reset()
              closeDecision()
            }}
          >
            {!checking && !moved && panel === 'approve' && !changes && siblings.length > 0 && (
              <>
                <p>
                  Slopworks will reapply other open changes and rerun their checks. Each change
                  still needs your approval.
                </p>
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
                  Slopworks can reapply these edits to the latest commit and record a new comparison{' '}
                  without calling the agent. If the edits conflict, this review stays open.
                </p>
                <p>
                  You’ll review the result before anything is{' '}
                  {project.github ? 'published' : 'merged'}.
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
                  {redirect ? 'What should change?' : 'Why are you passing on this?'}
                  <Textarea
                    autoFocus={!redirect}
                    required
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
                {redirect && (
                  <p>
                    {preview ? (
                      'Runs a scripted edit on the sample repository.'
                    ) : (
                      <>
                        {agent} receives{' '}
                        {moment
                          ? 'the attached frame, timestamp, '
                          : region
                            ? 'the full screenshot, selection, '
                            : ''}
                        feedback and{' '}
                        {run.repository ? 'a runnable snapshot of this revision' : 'editable files'}
                        . Provider charges may apply.
                      </>
                    )}
                  </p>
                )}
              </>
            ) : (
              <>
                {changes ? (
                  <div className="joint-review">
                    <p>
                      {project.github ? 'Publish to GitHub' : 'Merge locally'} in the order below.
                      Each commit is applied separately. If a step fails, retry approval to finish
                      the remaining repositories.
                    </p>
                    {changes.map((r) => (
                      <div key={r.id}>
                        <strong>
                          {r.key} · {r.branch}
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
                    {project.integration && !run.verification && (
                      <p>Combined integration check passed</p>
                    )}
                  </div>
                ) : (
                  <p>
                    Fast-forward <b>{project.name}</b> on <b>{run.branch}</b> to the exact commit
                    shown here.{' '}
                    {preview
                      ? 'This pushes only to the disposable preview repository.'
                      : project.github
                        ? 'An isolated job will push this commit to GitHub. Repository automations may run.'
                        : 'This changes files locally and does not push.'}
                  </p>
                )}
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
                {opinion.pending && (
                  <p role="alert">
                    The second opinion is still in progress. Approving now will cancel it.
                  </p>
                )}
                {opinion.saved?.verdict === 'concern' && (
                  <p role="alert">
                    <b>{opinion.saved.agent} · Concern</b> {opinion.saved.finding}{' '}
                    {opinion.saved.check}
                  </p>
                )}
                {run.challenge && run.challenge.verdict !== 'clear' && (
                  <p role="alert">
                    <b>Independent challenge · {run.challenge.verdict}</b> {run.challenge.finding}{' '}
                    {run.challenge.check}
                  </p>
                )}
                {!preview &&
                  !changes &&
                  (run.feature || run.proof) &&
                  (project.regressions?.length ?? 0) < 8 && (
                    <div className="profile-files">
                      <label>
                        <input type="checkbox" name="saveCheck" />
                        Save this {run.feature ? 'demo' : 'example'} as a regression check on future
                        runs
                      </label>
                    </div>
                  )}
                {run.repository && (
                  <p>Check the diff for added and deleted files before publishing.</p>
                )}
                {!changes && (
                  <code>
                    {project.path}
                    <br />
                    {run.base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
                  </code>
                )}
              </>
            )}
            <div className="end">
              <Button variant="outline" type="button" onClick={closeDecision}>
                Cancel
              </Button>
              {!checking && (
                <Button
                  type="submit"
                  disabled={blocked(moved ? 'refresh' : panel) || (needsFeedback && !reason.trim())}
                >
                  {moved
                    ? 'Update review'
                    : published
                      ? 'Confirm approval'
                      : panel === 'redirect'
                        ? 'Start revision'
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
                            : preview
                              ? 'Publish to demo'
                              : project.github
                                ? 'Publish to GitHub'
                                : 'Merge locally'}
                </Button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </article>
  )
}
