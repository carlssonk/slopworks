import { Button } from './catalyst/button'
import { Textarea } from './catalyst/textarea'
import { useState, useRef, useEffect } from 'react'
import {
  Check,
  ChevronDown,
  ChevronsLeftRight,
  CircleCheck,
  Columns2,
  GitBranch,
  Maximize2,
  MessageCircle,
  Monitor,
  ShieldCheck,
  Smartphone,
  X,
  CodeXml,
} from 'lucide-react'
import { devices, type Run, type Project } from './model'
import { Modal, ProjectIcon, labels, ago } from './shared'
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
  act: (candidate: Run, action: string, reason?: string) => Promise<boolean>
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
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (panel === 'checks' || panel === 'diff')
      panelRef.current?.firstElementChild?.scrollIntoView({ block: 'nearest' })
  }, [panel])
  const [expanded, setExpanded] = useState(false)
  const [reason, setReason] = useState('')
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
  const controls = (
    <div className="controls row">
      <div className="seg">
        {['Before', 'Split', 'After'].map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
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
            onClick={() => setDevice(d)}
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
      {device === 'mobile' && (
        <img
          className="backdrop"
          alt=""
          draggable={false}
          src={
            '/api/media/' + run.id + '/mobile-' + (mode === 'Before' ? 'before' : 'after') + '.png'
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
    <article className="review" tabIndex={-1} aria-label={run.goal}>
      <div className="post">
        <div className="viewer">
          {controls}
          {comparison}
          <div className="actions">
            {actionable && (
              <>
                <button className="approve" disabled={locked} onClick={() => toggle('approve')}>
                  <span>
                    <Check />
                  </span>
                  Approve
                </button>
                <button disabled={locked} onClick={() => toggle('redirect')}>
                  <span>
                    <MessageCircle />
                  </span>
                  Redirect
                </button>
                <button className="reject" disabled={locked} onClick={() => toggle('reject')}>
                  <span>
                    <X />
                  </span>
                  Reject
                </button>
              </>
            )}
            <button aria-expanded={panel === 'diff'} onClick={() => toggle('diff')}>
              <span>
                <CodeXml />
              </span>
              View diff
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
          <h2>{run.goal}</h2>
          {run.feedback && (
            <p>
              <b>v{run.revision} request</b> <span>{run.feedback}</span>
            </p>
          )}
          {run.reason && (
            <p>
              <b>Reason</b> {run.reason}
            </p>
          )}
        </div>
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
          <p className="limit">Screenshots only. Interactions untested.</p>
        </div>
        <div ref={panelRef}>
          {panel === 'checks' && (
            <section className="details">
              {run.checks?.map((c) => (
                <div key={c} className="row">
                  <Check />
                  {c}
                </div>
              ))}
              <p>
                Static Chromium captures at 1280 × 580 and 390 × 844. JavaScript, interactions,
                accessibility and performance are untested.
              </p>
              <code>
                {run.base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
              </code>
            </section>
          )}
          {panel === 'diff' && <pre>{run.diff}</pre>}
        </div>
        {historical ? (
          <Button outline onClick={() => viewRevision(latest.id)}>
            Back to latest · v{latest.revision}
          </Button>
        ) : (
          !actionable && <strong className="decision">{labels[run.status]}</strong>
        )}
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
          close={() => setPanel('')}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              await act(run, panel, reason)
              setPanel('')
            }}
          >
            {feedback ? (
              <>
                <label>
                  {panel === 'redirect' ? 'What should change?' : 'Why are you passing on this?'}
                  <Textarea
                    autoFocus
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
                {panel === 'redirect' && (
                  <p>
                    Codex will receive the current editable files and your feedback. This uses your
                    local Codex account.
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
              <Button outline type="button" onClick={() => setPanel('')}>
                Cancel
              </Button>
              <Button type="submit" color="frame" disabled={locked || (feedback && !reason.trim())}>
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
