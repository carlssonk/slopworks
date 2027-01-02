import { useEffect, useState } from 'react'
import { Download, Copy, Check } from 'lucide-react'
import { Modal } from './shared'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import {
  captureUrl,
  projectVersion,
  terminalEnabled,
  type Run,
  type State,
  type Region,
  type Moment,
} from './model'
import { request, useAction } from './request'

// Render only media already associated with this review. Export stays in the browser.
export async function attachment(id: string, mark: Region | Moment) {
  const path = captureUrl(id, mark.device)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  if ('width' in mark) {
    const region = mark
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
  } else {
    const moment = mark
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
  state,
  project,
  refresh,
}: {
  close: () => void
  manual: () => void
  state: State
  project?: string
  refresh: () => Promise<void>
}) {
  const [selected, select] = useState(project || state.projects[0]?.id)
  const { busy: saving, error, setError, perform } = useAction()
  const current = state.projects.find((p) => p.id === selected)
  const enabled = current && terminalEnabled(state, current)
  function toggle() {
    if (!current) return
    void perform(async () => {
      await request('projects/' + current.id + '/terminal', {
        version: projectVersion(current),
        enabled: !enabled,
      })
      await refresh()
    })
  }
  return (
    <Modal title="Agent permissions" close={close}>
      {state.access === 'local' && state.agents && (
        <section className="terminal-setup">
          <strong>Command access for new chats</strong>
          <p>
            Allow agents to run commands on this Mac, access the network, read Git history and use
            configured tools. This applies to all signed-in and paired devices. Commands can have
            effects before you approve a change.
          </p>
          <div className="task-scope">
            <select
              aria-label="Project"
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
              {enabled ? 'Disable commands' : 'Allow commands'}
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      <div className="end wrap">
        <Button variant="outline" onClick={manual}>
          Import manually
        </Button>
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
    const mark = region ?? moment
    if (mark)
      void attachment(run.id, mark)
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
