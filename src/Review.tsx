import { Button } from './catalyst/button'
import { Textarea } from './catalyst/textarea'
import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeftRight,
  CircleCheck,
  Columns2,
  GitBranch,
  Maximize2,
  Scan,
  MessageCircle,
  Monitor,
  ShieldCheck,
  Smartphone,
  X,
  CodeXml,
} from 'lucide-react'
import { devices, type Run, type Project, type Region } from './model'
import { Modal, ProjectIcon, labels, ago } from './shared'
import { RegionPreview } from './RegionPreview'
import { RevisionPicker } from './RevisionPicker'
export function Review({
  initial,
  history,
  project,
  locked,
  act,
}: {
  initial: Run
  history: Run[]
  project: Project
  locked: boolean
  act: (candidate: Run, action: string, reason?: string, region?: Region) => Promise<boolean>
}) {
  const [revision, setRevision] = useState(initial.id)
  const run = history.find((item) => item.id === revision) ?? initial
  const latest = history[0]
  const historical = latest.id !== run.id
  const actionable = !historical && run.status === 'review'
  const [mode, setMode] = useState('After')
  const [device, setDevice] = useState<keyof typeof devices>(() =>
    matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop',
  )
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
  }
  const feedback = panel === 'redirect' || panel === 'reject'
  const risk = run.diff?.split('\n').some((line) => /^\+\+\+ b\/.+\.html$/.test(line))
    ? 'Markup changed'
    : 'CSS only'
  const toggle = (s: string) => setPanel(panel === s ? '' : s)
  function viewRevision(id: string) {
    setRevision(id)
    if (mode === 'Before') setMode('After')
  }
  const picker = history.length > 1 && (
    <RevisionPicker history={history} selected={run} onChange={viewRevision} />
  )
  const description = (
    <>
      <h2>{run.goal}</h2>
      {run.feedback && (
        <p>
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
    <div className="controls row">
      <div className="seg">
        {['Before', 'Split', 'After'].map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              setMode(m)
            }}
          >
            {m === 'Split' && <Columns2 />}
            {m}
          </button>
        ))}
      </div>
      <div className="row devices">
        {(['desktop', 'mobile'] as const).map((d) => (
          <button
            key={d}
            className="icon"
            aria-label={d === 'desktop' ? 'Desktop' : 'Mobile'}
            aria-pressed={device === d}
            onClick={() => {
              if (evidence && !expanded) setPanel('')
              setDevice(d)
            }}
          >
            {d === 'desktop' ? <Monitor /> : <Smartphone />}
          </button>
        ))}
        {!expanded && (
          <button className="icon" aria-label="Expand comparison" onClick={() => setExpanded(true)}>
            <Maximize2 />
          </button>
        )}
      </div>
    </div>
  )
  const comparison = (
    <div className={'stage ' + device}>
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
        style={{ aspectRatio: devices[device].width + '/' + devices[device].height }}
      >
        {['before', 'after'].map((side, i) => (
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
        ))}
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
      className="review"
      tabIndex={-1}
      aria-label={run.goal}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !expanded && evidence) setPanel('')
      }}
    >
      <div className="post">
        <div className="viewer">
          {controls}
          <div className="media">
            <div className="capture" inert={evidence}>
              {comparison}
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
                    {run.checks?.map((c) => (
                      <div key={c} className="row">
                        <Check />
                        {c}
                      </div>
                    ))}
                    <p>
                      Static Chromium captures at 1280 × 580 and 390 × 844. JavaScript,
                      interactions, accessibility and performance are untested.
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
                <button disabled={locked} onClick={() => toggle('redirect')}>
                  <span className="action-icon">
                    <MessageCircle />
                  </span>
                  <span className="action-label">Redirect</span>
                </button>
                <button className="reject" disabled={locked} onClick={() => toggle('reject')}>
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
              <p>
                {run.provider === 'Sample' ? 'Sample project' : run.provider} · {ago(run.time)}{' '}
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
            <span className="green row">
              <CircleCheck />
              {run.checks?.length} checks passed
            </span>
            <span className="divider" />
            <span className="row">
              <ShieldCheck />
              {risk}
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
            <strong className="decision">{labels[run.status]}</strong>
          ) : (
            <p className="limit">Screenshots only. Interactions untested.</p>
          )}
        </div>
      </div>
      {(panel === 'approve' || feedback) && actionable && (
        <Modal
          title={
            feedback
              ? panel === 'redirect'
                ? 'Request a revision'
                : 'Reject this change'
              : 'Approve change?'
          }
          close={closeDecision}
        >
          <form
            className={redirect ? 'redirect-form' : undefined}
            onSubmit={async (e) => {
              e.preventDefault()
              await act(run, panel, reason, redirect ? region : undefined)
              closeDecision()
            }}
          >
            {feedback ? (
              <>
                {redirect && (
                  <div className="region-editor">
                    <div className="between">
                      <strong>
                        {device === 'desktop' ? 'Desktop' : 'Mobile'} · After · v{run.revision}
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
                    {region
                      ? 'Sends the full screenshot, selection, feedback and editable files to Codex.'
                      : 'Sends feedback and editable files to Codex.'}{' '}
                    Uses your local Codex account.
                  </p>
                )}
              </>
            ) : (
              <>
                <p>
                  Fast-forward <b>{project.name}</b> on <b>{run.branch}</b> to the exact commit
                  shown here. This changes files locally and does not push.
                </p>
                <code>
                  {project.path}
                  <br />
                  {run.base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
                </code>
              </>
            )}
            <div className="end">
              <Button outline type="button" onClick={closeDecision}>
                Cancel
              </Button>
              <Button
                type="submit"
                color="slopworks"
                disabled={locked || (feedback && !reason.trim())}
              >
                {panel === 'redirect'
                  ? 'Start revision'
                  : panel === 'reject'
                    ? 'Reject change'
                    : 'Merge locally'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </article>
  )
}
