import { Explore } from './Explore'
import { Faces, Lineup } from './Teammates'
import { StudioDetails, studioSummary } from './Studio'
import { AppliedPreferences } from './Preferences'
import { VisualBadge, VisualDetails } from './VisualReview'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { request } from './request'
import { useState, useRef, useEffect } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeftRight,
  CircleCheck,
  Columns2,
  GitBranch,
  Maximize2,
  Film,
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
  ) => Promise<boolean>
}) {
  const [revision, setRevision] = useState(initial.id)
  const root = history.find((item) => item.id === revision) ?? initial
  const [selected, setSelected] = useState('')
  const [reveal, setReveal] = useState(false)
  const alternative = root.explore?.options.find((o) => o.id === selected && o.status === 'review')
  const letter = alternative && (root.explore!.options[0] === alternative ? 'A' : 'B')
  const run = alternative ?? root
  const session = run.autonomy
    ? state.autonomy?.sessions.find((s) => s.id === run.autonomy)
    : undefined
  const idea = session?.findings
    .find((f) => f.project === run.project)
    ?.ideas.find((i) => i.run === run.id)
  const article = useRef<HTMLElement>(null)
  useEffect(() => {
    if (alternative) article.current?.scrollIntoView({ block: 'start' })
  }, [alternative?.id])
  const latest = history[0]
  const historical = latest.id !== root.id
  const actionable = !historical && root.status === 'review'
  const [mode, setMode] = useState('After')
  const available = viewsFor(run.recording?.kind)
  const [device, setDevice] = useState<View>(() =>
    available.includes('mobile') && matchMedia('(max-width: 640px)').matches
      ? 'mobile'
      : available[0],
  )
  const [playback, setPlayback] = useState(!!run.recording)
  const elapsed = useRef(0)
  const [cue, setCue] = useState(0)
  const [moment, setMoment] = useState<Moment>()
  const orientation = device === 'mobile' ? 'mobile' : 'desktop'
  const viewLabel = device[0].toUpperCase() + device.slice(1)
  const [split, setSplit] = useState(40)
  const [panel, setPanel] = useState('')
  const evidence = panel === 'checks' || panel === 'diff'
  const [expanded, setExpanded] = useState(false)
  const [reason, setReason] = useState('')
  const [region, setRegion] = useState<Region>()
  const redirect = panel === 'redirect'
  function closeDecision() {
    setPanel('')
    setReason('')
    setRegion(undefined)
    setMoment(undefined)
  }
  const feedback = panel === 'redirect' || panel === 'reject'
  const [branch, setBranch] = useState<{ head?: string; error?: string }>({})
  const checkHead = actionable && (panel === 'approve' || redirect)
  useEffect(() => {
    setBranch({})
    if (!checkHead) return
    const controller = new AbortController()
    request('runs/' + run.id + '/head', undefined, controller.signal)
      .then(({ head }) => {
        if (!controller.signal.aborted) setBranch({ head })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setBranch({ error: e.message })
      })
    return () => controller.abort()
  }, [checkHead, run.id])
  const checking = checkHead && !branch.head
  const published = checkHead && branch.head && branch.head === run.candidate
  const moved = checkHead && branch.head && !published && branch.head !== run.base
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
    setSelected('')
    if (history.some((item) => item.id === id && item.explore)) {
      closeDecision()
      setExpanded(false)
    }
    elapsed.current = 0
    if (mode === 'Before') setMode('After')
  }
  const picker = history.length > 1 && (
    <RevisionPicker history={history} selected={root} onChange={viewRevision} />
  )
  if (root.explore && !alternative)
    return (
      <Explore
        run={root}
        project={project}
        device={device}
        setDevice={setDevice}
        picker={picker}
        open={(id) => {
          setSelected(id)
          setMode('After')
          elapsed.current = 0
        }}
        act={act}
        locked={locked}
        actionable={actionable}
        reveal={reveal}
        toggle={() => setReveal(!reveal)}
      />
    )
  const description = (
    <>
      <h2>{run.goal}</h2>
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
      {run.reason && (
        <p>
          <b>Reason</b> {run.reason}
        </p>
      )}
    </>
  )
  const controls = (
    <div className="controls row" data-stills={(run.recording && !playback) || undefined}>
      <div className="seg">
        {(playback ? ['Before', 'After'] : ['Before', 'Split', 'After']).map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              if (mode !== m) elapsed.current = 0
              setMode(m)
            }}
          >
            {m === 'Split' && <Columns2 />}
            {m}
          </button>
        ))}
      </div>
      <div className="row devices">
        {run.recording && (
          <button
            className="icon"
            aria-label={playback ? 'Compare screenshots' : 'Play recordings'}
            title={playback ? 'Compare screenshots' : 'Play recordings'}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              if (mode === 'Split') setMode('After')
              setPlayback(!playback)
              elapsed.current = 0
            }}
          >
            {playback ? <Picture /> : <Film />}
          </button>
        )}
        {run.recording?.kind === 'game' ? (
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
  const comparison = (
    <div className={'stage ' + orientation}>
      {(device === 'mobile' || !expanded) && (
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
        style={{ aspectRatio: views[device].width + '/' + views[device].height }}
      >
        {playback ? (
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
        {mode === 'Split' && (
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
        {alternative && (
          <div className="between explore-back">
            <button
              className="plain"
              onClick={() => {
                closeDecision()
                setSelected('')
              }}
            >
              <ArrowLeft /> Compare alternatives
            </button>
            <strong>Version {letter}</strong>
          </div>
        )}
        <div className={'viewer ' + orientation + '-view'}>
          {controls}
          <div className="media">
            <div className="capture" inert={evidence}>
              {!(playback && (expanded || evidence || panel)) && comparison}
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
                    <StudioDetails run={run} />
                    {idea && (
                      <div className="grid gap-2 text-sm wrap-anywhere">
                        <strong>
                          Autonomy ·{' '}
                          {state.autonomy?.plans.find((p) => p.id === session?.plan)?.goal}
                        </strong>
                        <p>{idea.evidence}</p>
                        <p>{idea.benefit}</p>
                        <p>Expected · {idea.test}</p>
                      </div>
                    )}
                    {run.visual && (
                      <>
                        <VisualDetails run={run} />
                        <strong>{risk} · Functional checks</strong>
                      </>
                    )}
                    <AppliedPreferences rules={run.preferences} />
                    {run.builderReport && (
                      <details>
                        <summary>Claude’s test notes · self-reported</summary>
                        <p className="break-words">{run.builderReport.observation}</p>
                        <ul className="list-disc pl-5 break-words">
                          {run.builderReport.commands.map((command, i) => (
                            <li key={i}>{command}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {run.feature && (
                      <>
                        <strong>Feature checks · After</strong>
                        {run.feature.requirements.map(({ label, view }, i) => (
                          <div className="row" key={i}>
                            <Check />
                            {view ? view + ' only · ' : ''}
                            {label}
                          </div>
                        ))}
                        {run.repaired && <p>Passed after one repair.</p>}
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
                        <strong className="mt-2">Regression checks · Before and After</strong>
                      </>
                    )}
                    {!run.feature &&
                      actionable &&
                      !preview &&
                      run.recording?.kind === 'browser' && (
                        <>
                          <Button
                            variant="outline"
                            type="button"
                            disabled={locked}
                            onClick={() => void act(run, 'rerecord')}
                          >
                            <Film />
                            Record feature demo
                          </Button>
                          <p>
                            Uses {agent} to verify this commit in a new revision. No code changes.
                          </p>
                        </>
                      )}
                    {run.checks?.map((c) => (
                      <div key={c} className="row">
                        <Check />
                        {c}
                      </div>
                    ))}
                    <p>
                      {run.feature
                        ? 'Regression checks run on desktop and mobile. Demo checks run on both unless marked. Other interactions, accessibility and performance are untested.'
                        : run.recording
                          ? 'Only the configured scenario was checked. Recordings are silent. Other interactions, accessibility and performance are untested.'
                          : 'Static Chromium captures at 1280 × 580 and 390 × 844. JavaScript, interactions, accessibility and performance are untested.'}
                    </p>
                    <code>
                      {run.base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
                    </code>
                  </section>
                )}
                {panel === 'diff' && <pre tabIndex={0}>{run.diff}</pre>}
              </div>
            )}
          </div>
          <div className="actions">
            {actionable && (
              <>
                <button className="approve" disabled={locked} onClick={() => toggle('approve')}>
                  <span className="action-icon">
                    <Check />
                  </span>
                  <span className="action-label">Approve</span>
                </button>
                <button
                  disabled={locked}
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
                {!alternative && (
                  <button className="reject" disabled={locked} onClick={() => toggle('reject')}>
                    <span className="action-icon">
                      <X />
                    </span>
                    <span className="action-label">Reject</span>
                  </button>
                )}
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
              <p>
                {alternative && !reveal ? (
                  'Explore · ' + letter
                ) : run.studio ? (
                  <button
                    type="button"
                    className="plain studio-summary"
                    aria-expanded={panel === 'checks'}
                    onClick={() => toggle('checks')}
                  >
                    <Faces run={run} />
                    <span>{studioSummary(run)}</span>
                  </button>
                ) : run.autonomy ? (
                  <button
                    type="button"
                    className="plain studio-summary"
                    aria-expanded={panel === 'checks'}
                    onClick={() => toggle('checks')}
                  >
                    Autonomy · {run.provider}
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
                  {run.branch}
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
              {project.name} · {run.branch} · v{run.revision}
            </p>
            {description}
            {run.moment && run.parent && (
              <Recording
                id={run.fromOption ?? run.parent}
                device={run.moment.device}
                start={run.moment.seconds}
              />
            )}
            {run.region && run.parent && (
              <div className="grid gap-2">
                <strong>
                  Marked on v{run.revision - 1} · {run.region.device}
                </strong>
                <RegionPreview
                  id={run.fromOption ?? run.parent}
                  device={run.region.device}
                  region={run.region}
                />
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
            <span className="green row functional-label">
              <CircleCheck />
              {(run.checks?.length ?? 0) + (run.feature?.requirements.length ?? 0)} checks
              {run.visual ? <span className="checks-passed">passed</span> : ' passed'}
            </span>
            <span className="divider" />
            <span className={run.visual ? 'row visual-context' : 'row'}>
              <ShieldCheck />
              {risk}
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
            <strong className="decision">
              {alternative && root.explore?.chosen !== run.id
                ? 'Alternative ' + letter
                : labels[root.status]}
            </strong>
          ) : (
            <p className="limit">
              {run.feature
                ? 'Feature demo in After.'
                : run.recording
                  ? 'Only the configured scenario was tested.'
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
              if (checking || locked) return
              await act(
                run,
                moved ? 'refresh' : published ? 'approve' : panel,
                needsFeedback ? reason : undefined,
                redirect && needsFeedback ? region : undefined,
                redirect && needsFeedback ? moment : undefined,
              )
              closeDecision()
            }}
          >
            {letter && <strong>Version {letter}</strong>}
            {checking ? (
              branch.error ? (
                <p role="alert">{branch.error}</p>
              ) : (
                <p role="status">Checking {run.branch}…</p>
              )
            ) : moved ? (
              <>
                <p>
                  <b>{run.branch}</b> moved from <code>{run.base.slice(0, 8)}</code> to{' '}
                  <code>{branch.head!.slice(0, 8)}</code> since this review was recorded.
                </p>
                <p>
                  Slopworks can reapply these edits to the latest commit and record a new comparison{' '}
                  {run.studio
                    ? 'with another independent review and no automatic edits.'
                    : 'without calling the agent.'}{' '}
                  If the edits conflict, this review stays open.
                </p>
                <p>
                  You’ll review the result before anything is{' '}
                  {project.github ? 'published' : 'merged'}.
                </p>
              </>
            ) : published ? (
              <p>
                <b>{run.branch}</b> already points to this exact commit. Confirm to mark the review
                approved.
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
                {redirect && !playback && (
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
                {redirect && run.studio && <Lineup state={state} />}
                {redirect && (
                  <p>
                    {preview ? (
                      'Runs a scripted edit on the sample repository.'
                    ) : (
                      <>
                        {run.studio ? 'The Studio builder' : agent} receives{' '}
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
                <p>
                  Fast-forward <b>{project.name}</b> on <b>{run.branch}</b> to the exact commit
                  shown here.{' '}
                  {preview
                    ? 'This pushes only to the disposable preview repository.'
                    : project.github
                      ? 'An isolated job will push this commit to GitHub. Repository automations may run.'
                      : 'This changes files locally and does not push.'}
                </p>
                {run.repository && (
                  <p>Check the diff for added and deleted files before publishing.</p>
                )}
                <code>
                  {project.path}
                  <br />
                  {run.base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
                </code>
              </>
            )}
            <div className="end">
              <Button variant="outline" type="button" onClick={closeDecision}>
                Cancel
              </Button>
              {!checking && (
                <Button type="submit" disabled={locked || (needsFeedback && !reason.trim())}>
                  {moved
                    ? 'Update review'
                    : published
                      ? 'Confirm approval'
                      : panel === 'redirect'
                        ? 'Start revision'
                        : panel === 'reject'
                          ? 'Reject change'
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
