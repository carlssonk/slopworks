import { useState, useRef, type ReactNode } from 'react'
import {
  ArrowRight,
  Eye,
  EyeOff,
  Film,
  Image,
  Monitor,
  Smartphone,
  RotateCcw,
  CircleCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { Run, Project, View } from './model'
import { Modal, ProjectIcon, labels } from './shared'
import './explore.css'

export function Explore({
  run,
  project,
  device,
  setDevice,
  picker,
  open,
  act,
  locked,
  actionable,
  reveal,
  toggle,
}: {
  run: Run
  project: Project
  device: View
  setDevice: (view: View) => void
  picker: ReactNode
  open: (id: string) => void
  act: (item: Run, action: string, reason?: string) => Promise<boolean>
  locked: boolean
  actionable: boolean
  reveal: boolean
  toggle: () => void
}) {
  const [original, setOriginal] = useState(false)
  const [fullGoal, setFullGoal] = useState(false)
  const [video, setVideo] = useState(false)
  const [reject, setReject] = useState(false)
  const grid = useRef<HTMLDivElement>(null)
  const { options, chosen } = run.explore!
  const reference = options.find((o) => o.status === 'review')!
  const media = (item: Run, label: string, before = false) => {
    const base = '/api/media/' + item.id + '/' + device + (before ? '-before' : '-after')
    return video ? (
      <video
        key={base}
        controls
        playsInline
        muted
        preload="metadata"
        aria-label={label + ' recording'}
        poster={base + '.png'}
        src={base + '.webm'}
      />
    ) : (
      <img src={base + '.png'} alt={label + ' · ' + device} />
    )
  }
  return (
    <article className="review explore" tabIndex={-1} aria-label={run.goal}>
      <div className="explore-title">
        <div className="row">
          <ProjectIcon project={project} />
          <strong>{project.name}</strong>
          <span>Explore</span>
          {picker}
        </div>
        <h2>
          {run.goal.length > 135 && !fullGoal
            ? run.goal.slice(0, 135).replace(/\s+\S*$/, '') + '…'
            : run.goal}
        </h2>
        {run.goal.length > 135 && (
          <button className="plain" aria-expanded={fullGoal} onClick={() => setFullGoal(!fullGoal)}>
            {fullGoal ? 'Show less' : 'Full objective'}
          </button>
        )}
      </div>
      <div className="between explore-tools">
        <div className="seg">
          <button aria-pressed={!original} onClick={() => setOriginal(false)}>
            Compare
          </button>
          <button aria-pressed={original} onClick={() => setOriginal(true)}>
            Original
          </button>
        </div>
        <div className="row devices">
          {run.recording && (
            <button
              className="icon"
              aria-label={video ? 'Show screenshots' : 'Show recordings'}
              onClick={() => setVideo(!video)}
            >
              {video ? <Image /> : <Film />}
            </button>
          )}
          <button
            className="icon"
            aria-label="Desktop"
            aria-pressed={device === 'desktop'}
            onClick={() => setDevice('desktop')}
          >
            <Monitor />
          </button>
          <button
            className="icon"
            aria-label="Mobile"
            aria-pressed={device === 'mobile'}
            onClick={() => setDevice('mobile')}
          >
            <Smartphone />
          </button>
        </div>
      </div>
      {original ? (
        <div className={'explore-original ' + device}>{media(reference, 'Original', true)}</div>
      ) : (
        <div className={'explore-grid ' + device} ref={grid}>
          {options.map((item, i) => {
            const letter = i ? 'B' : 'A'
            const ready = item.status === 'review'
            const selected = chosen === item.id
            return (
              <section key={item.id} className="card">
                <div className="between explore-label">
                  <strong>{letter}</strong>
                  {ready ? (
                    <span className="row">
                      <CircleCheck />
                      {selected
                        ? run.status === 'approved'
                          ? 'Approved'
                          : 'Selected'
                        : 'Verified'}
                    </span>
                  ) : (
                    <span>Failed</span>
                  )}
                </div>
                {ready ? (
                  video ? (
                    media(item, letter)
                  ) : (
                    <button
                      className="explore-image"
                      aria-label={'Inspect ' + letter}
                      onClick={() => open(item.id)}
                    >
                      {media(item, letter)}
                    </button>
                  )
                ) : (
                  <p role="status">
                    {reveal
                      ? item.error
                      : 'Verification did not finish. Reveal approaches to see the details.'}
                  </p>
                )}
                {reveal && (
                  <p>
                    <b>{item.provider}</b> · {item.direction}
                  </p>
                )}
                {ready ? (
                  <Button variant="outline" onClick={() => open(item.id)}>
                    Review {letter} <ArrowRight />
                  </Button>
                ) : (
                  actionable && (
                    <Button
                      variant="outline"
                      disabled={locked}
                      onClick={() => void act(item, 'retry')}
                    >
                      <RotateCcw /> Retry {letter}
                    </Button>
                  )
                )}
              </section>
            )
          })}
        </div>
      )}
      <div className="between explore-footer">
        <button className="plain" aria-pressed={reveal} onClick={toggle}>
          {reveal ? <EyeOff /> : <Eye />}
          {reveal ? 'Hide approaches' : 'Reveal approaches'}
        </button>
        {video && !original && options.every((o) => o.status === 'review') && (
          <button
            className="plain"
            onClick={() => {
              grid.current?.querySelectorAll('video').forEach((player) => {
                player.currentTime = 0
                void player.play().catch(() => {})
              })
            }}
          >
            Replay both
          </button>
        )}
        {actionable ? (
          <button className="plain" disabled={locked} onClick={() => setReject(true)}>
            Keep original
          </button>
        ) : (
          <strong>{labels[run.status]}</strong>
        )}
      </div>
      {run.reason && <p>{run.reason}</p>}
      {actionable && (
        <p>Open a version to see its checks and diff, request a revision or approve it.</p>
      )}
      {reject && (
        <Modal title="Keep the original?" close={() => setReject(false)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const reason = String(new FormData(e.currentTarget).get('reason')).trim()
              if (reason && (await act(run, 'reject', reason))) setReject(false)
            }}
          >
            <p>This closes both alternatives and leaves the branch unchanged.</p>
            <label>
              Why are you passing on these versions?
              <Textarea required autoFocus name="reason" maxLength={1200} />
            </label>
            <div className="end">
              <Button type="button" variant="outline" onClick={() => setReject(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={locked}>
                Reject both
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </article>
  )
}
