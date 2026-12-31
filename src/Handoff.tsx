import { useEffect, useState } from 'react'
import { Download, Copy, Check, ChevronRight, Repeat2 } from 'lucide-react'
import { Modal } from './shared'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { terminalEnabled, type Run, type State } from './model'
import { request } from './request'

// Render only media already associated with this review. Export stays in the browser.
export async function attachment(run: Run) {
  const { region, moment } = run.changeRequest!
  const device = (region ?? moment)!.device
  const path = './api/media/' + run.id + '/' + device + '-after'
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  if (region) {
    const image = new Image()
    image.src = path + '.png'
    await image.decode()
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    ctx.drawImage(image, 0, 0)
    for (const [color, width] of [
      ['white', 6],
      ['#ff2856', 4],
    ] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.strokeRect(region.x, region.y, region.width, region.height)
    }
  } else if (moment) {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    await new Promise<void>((resolve, reject) => {
      video.onerror = () => reject(Error('Could not open recording.'))
      video.onloadeddata = () => {
        if (!moment.seconds) resolve()
        else video.currentTime = moment.seconds
      }
      video.onseeked = () => resolve()
      video.src = path + '.webm'
    })
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    ctx.drawImage(video, 0, 0)
    video.removeAttribute('src')
    video.load()
  }
  return canvas.toDataURL('image/png')
}

function pushCommand(revision?: string) {
  const port = window.location.port
  return (
    'slopworks push' +
    (revision ? ' --revision ' + revision : '') +
    ' --wait' +
    (port && port !== '4317' ? ' --port ' + port : '')
  )
}

export function CopyMessage({ message, label }: { message: string; label: string }) {
  const [copied, setCopied] = useState('')
  return (
    <>
      {copied === 'error' && <p role="alert">Select and copy the text above.</p>}
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(message)
            setCopied('ok')
          } catch {
            setCopied('error')
          }
        }}
      >
        {copied === 'ok' ? (
          <>
            <Check /> Copied
          </>
        ) : (
          <>
            <Copy />
            {label}
          </>
        )}
      </Button>
    </>
  )
}

export function SubmitHelp({
  close,
  manual,
  autopilot,
  state,
  project,
  refresh,
}: {
  close: () => void
  manual: () => void
  autopilot: () => void
  state: State
  project?: string
  refresh: () => Promise<void>
}) {
  const [selected, select] = useState(project || state.projects[0]?.id)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const current = state.projects.find((p) => p.id === selected)
  const enabled = current && terminalEnabled(state, current)
  async function toggle() {
    if (!current || saving) return
    setSaving(true)
    setError('')
    try {
      await request('projects/' + current.id + '/terminal', {
        version: current.version ?? current.id,
        enabled: !enabled,
      })
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const intro = 'Work on a separate branch or worktree. Commit the finished change and run'
  const command = pushCommand()
  const end = 'Return the review link and any warnings. Leave approval and release to me.'
  const message = [intro, command, end].join('\n\n')
  return (
    <Modal title="Agent setup" close={close}>
      {state.access === 'local' && state.agents && (
        <section className="terminal-setup">
          <strong>Terminal mode for New task</strong>
          <p>
            Tasks from your Mac and phone can run commands, use the network, read Git history and
            load your CLI tools and skills. Only enable this for projects and devices you trust.
          </p>
          <div className="task-scope">
            <select
              aria-label="Terminal project"
              value={selected}
              disabled={saving}
              onChange={(e) => {
                select(e.target.value)
                setError('')
              }}
            >
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant={enabled ? 'outline' : 'default'}
              disabled={saving || !current}
              onClick={toggle}
            >
              {enabled ? 'Disable Terminal' : 'Enable Terminal'}
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      <section className="terminal-setup">
        <strong>Automatic terminal handoff</strong>
        <p>
          Run <code>pnpm setup:agents</code> in Slopworks once. New Codex and Claude Code sessions
          will get instructions to submit finished changes in connected projects. Keep Slopworks
          running.
        </p>
      </section>
      <button className="pilot-option" onClick={autopilot}>
        <Repeat2 />
        <span>
          <strong>Autopilot</strong>
          <small>Keep building follow-ups within a limit.</small>
        </span>
        <ChevronRight />
      </button>
      <details className="profile-group">
        <summary>
          <ChevronRight />
          Manual handoff
        </summary>
        <div>
          <p>For another agent or an existing session, copy these instructions.</p>
          <div className="agent-instruction">
            {intro}
            <code>{command}</code>
            {end}
          </div>
          <p>
            Run <code>pnpm setup:agents --manual</code> to remove automatic instructions and keep
            the command.
          </p>
        </div>
      </details>
      <div className="end wrap">
        <Button variant="outline" onClick={manual}>
          Import manually
        </Button>
        <CopyMessage message={message} label="Copy instructions" />
      </div>
    </Modal>
  )
}

export function Handoff({
  run,
  cloud,
  close,
  revise,
  edit,
}: {
  run: Run
  cloud: boolean
  close: () => void
  revise: () => void
  edit: () => void
}) {
  const { text, region, moment } = run.changeRequest!
  const [image, setImage] = useState('')
  useEffect(() => {
    if (region || moment)
      void attachment(run)
        .then(setImage)
        .catch(() => setImage('failed'))
  }, [run.id, JSON.stringify(region ?? moment)])
  const message = [
    'Please revise “' + run.goal + '”.',
    ...(run.repositories?.filter((r) => r.candidate).map((r) => r.key + ' · ' + r.candidate) ?? [
      (run.source ? run.source + ' · ' : 'Commit ') + run.candidate,
    ]),
    region &&
      region.device +
        ' screenshot · ' +
        region.width +
        ' × ' +
        region.height +
        ' px at (' +
        region.x +
        ', ' +
        region.y +
        ')',
    moment && moment.device + ' recording at ' + moment.seconds.toFixed(2) + 's',
    text,
    'Commit the revision on a separate branch and return it for review. Leave ' +
      (run.repositories ? 'the release branches' : run.branch) +
      ' unchanged.',
    cloud
      ? 'Slopworks review ' + run.id
      : 'From the updated worktree, run ' +
        pushCommand(run.id) +
        ' and return the new review link and warnings.',
  ]
    .filter(Boolean)
    .join('\n\n')
  return (
    <Modal title="Changes requested" close={close}>
      <p>
        Feedback is saved on v{run.revision}. Copy it to your coding tool
        {region || moment ? ' and attach the image separately' : ''}.
      </p>
      <Textarea
        aria-label="Feedback for coding tool"
        readOnly
        rows={7}
        value={message}
        onFocus={(e) => e.target.select()}
      />
      {(region || moment) &&
        (image === 'failed' ? (
          <p role="alert">Image unavailable. The location is included in the text.</p>
        ) : image ? (
          <a className="handoff" download={'review-' + run.id + '.png'} href={image}>
            <img alt="Feedback attachment" src={image} />
            <Download size={16} />
            Download PNG
          </a>
        ) : (
          <p>Preparing image…</p>
        ))}
      <div className="end wrap">
        <Button variant="ghost" onClick={edit}>
          Edit
        </Button>
        <Button variant="outline" onClick={revise}>
          {cloud ? 'Import revision' : 'Import manually'}
        </Button>
        <CopyMessage message={message} label="Copy feedback" />
      </div>
    </Modal>
  )
}
