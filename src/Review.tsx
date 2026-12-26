import { useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronsLeftRight,
  CircleCheck,
  Columns2,
  GitBranch,
  Maximize2,
  MessageSquare,
  Monitor,
  ShieldCheck,
  Smartphone,
  X,
  FileCode2,
} from 'lucide-react'
import { devices, type Run, type Project } from './model'
import { Modal, ProjectIcon, labels, ago } from './shared'
export function Review({
  run,
  project,
  locked,
  act,
}: {
  run: Run
  project: Project
  locked: boolean
  act: (action: string, reason?: string) => Promise<boolean>
}) {
  const [mode, setMode] = useState('After')
  const [device, setDevice] = useState<keyof typeof devices>('desktop')
  const [split, setSplit] = useState(40)
  const [panel, setPanel] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [reason, setReason] = useState('')
  const feedback = panel === 'redirect' || panel === 'reject'
  const risk = run.diff?.split('\n').some((line) => /^\+\+\+ b\/.+\.html$/.test(line))
    ? 'Markup changed'
    : 'CSS only'
  const toggle = (s: string) => setPanel(panel === s ? '' : s)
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
      </div>
      {!expanded && (
        <button className="icon" aria-label="Expand comparison" onClick={() => setExpanded(true)}>
          <Maximize2 />
        </button>
      )}
    </div>
  )
  const comparison = (
    <div className={'stage ' + device}>
      <div
        className="viewport"
        style={{ aspectRatio: devices[device].width + '/' + devices[device].height }}
      >
        {['before', 'after'].map((side, i) => (
          <img
            key={device + side}
            alt={side + ' · ' + device + ' · ' + run.goal}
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
    <article className="card review">
      <div className="between meta">
        <div className="row">
          <ProjectIcon project={project} />
          <strong>{project.name}</strong>
          <span>·</span>
          <span>{run.provider === 'Sample' ? 'Sample project' : 'Codex'}</span>
          <span>·</span>
          <span>{ago(run.time)}</span>
        </div>
        <span className="row branch">
          <GitBranch />
          {run.branch} <span> / </span> v{run.revision}
        </span>
      </div>
      <div className="headline between">
        <h2>{run.goal}</h2>
        {controls}
      </div>
      {run.feedback && <p className="quote">{run.feedback}</p>}
      {comparison}
      {expanded && (
        <Modal title={project.name} large close={() => setExpanded(false)}>
          {controls}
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
        <button className="plain" onClick={() => toggle('diff')}>
          <FileCode2 />
          View diff
        </button>
      </div>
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
      <footer>
        <p className="limit">Screenshots only. Interactions untested.</p>
        {run.status === 'review' ? (
          <div className="row actions">
            <button className="plain danger" disabled={locked} onClick={() => toggle('reject')}>
              <X />
              Reject
            </button>
            <button disabled={locked} onClick={() => toggle('redirect')}>
              <MessageSquare />
              Redirect
            </button>
            <button className="primary" disabled={locked} onClick={() => toggle('approve')}>
              <Check />
              Approve
            </button>
          </div>
        ) : (
          <strong>{labels[run.status]}</strong>
        )}
      </footer>
      {(panel === 'approve' || feedback) && run.status === 'review' && (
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
              await act(panel, reason)
              setPanel('')
            }}
          >
            {feedback ? (
              <>
                <label>
                  {panel === 'redirect' ? 'What should change?' : 'Why are you passing on this?'}
                  <textarea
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
              <button type="button" onClick={() => setPanel('')}>
                Cancel
              </button>
              <button className="primary" disabled={locked || (feedback && !reason.trim())}>
                {panel === 'redirect'
                  ? 'Start revision'
                  : panel === 'reject'
                    ? 'Reject change'
                    : 'Merge locally'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </article>
  )
}
