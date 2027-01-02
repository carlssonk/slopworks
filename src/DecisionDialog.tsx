import { errorMessage } from './errors'
import { useEffect, useState } from 'react'
import type { Decision } from '../server/decision'
import {
  agentNames,
  type Agent,
  type Moment,
  type Project,
  type Region,
  type Run,
  type State,
  type View,
} from './model'
import { checksFailed, finding, type reviewEvidence } from './verification'
import { request } from './request'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { Recording } from './Recording'
import { RegionPreview } from './RegionPreview'
import { Modal } from './shared'

type Branch =
  | { status: 'checking' }
  | { status: 'error'; error: string }
  | { status: 'ready' | 'published' | 'moved'; head: string; changed?: string[] }
export type ReviewAction =
  | Exclude<Decision, { action: 'cancel' }>
  | { action: 'send'; agent: Agent; reason: string; mark?: Region | Moment }

type Props = {
  run: Run
  state: State
  project: Project
  blocked: boolean
  submit: (action: ReviewAction) => Promise<void>
  close: () => void
}

export function Approval({
  run,
  state,
  project,
  blocked,
  submit,
  close,
  revise,
  summary,
}: Props & {
  revise: () => void
  summary: ReturnType<typeof reviewEvidence>
}) {
  const [branch, setBranch] = useState<Branch>({ status: 'checking' })
  useEffect(() => {
    const controller = new AbortController()
    request<{ head: string; changed?: string[] }>(
      'runs/' + run.id + '/head',
      undefined,
      controller.signal,
    )
      .then(({ head, changed }) => {
        if (controller.signal.aborted) return
        if (!head) throw Error('Missing release branch head.')
        const status =
          head === run.candidate
            ? 'published'
            : changed?.length || head !== run.base
              ? 'moved'
              : 'ready'
        setBranch({ status, head, changed })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setBranch({ status: 'error', error: errorMessage(error) })
      })
    return () => controller.abort()
  }, [run.id, run.base, run.candidate])
  const { changes, issues, limited, coverage } = summary
  const release = project.github ? 'Publish to GitHub' : 'Merge locally'
  const { status } = branch
  const titles = {
    error: 'Checking branch',
    checking: 'Checking branch',
    moved: 'Branch changed',
    published: 'Change already applied',
    ready: 'Approve change?',
  }
  const label = {
    error: '',
    checking: '',
    moved: state.access === 'phone' ? '' : 'Import revision',
    published: 'Confirm approval',
    ready: summary.partial
      ? 'Finish publication'
      : changes && changes.length > 1
        ? 'Approve all'
        : release,
  }[status]
  const report = run.verification
  const manual = summary.manual.size
  const siblings =
    !changes &&
    state.runs.some(
      (r) =>
        r.id !== run.id &&
        r.project === run.project &&
        r.status === 'review' &&
        (!run.autopilot || run.autopilot.id !== r.autopilot?.id),
    )

  return (
    <Modal title={titles[status]} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (blocked || !label) return
          if (status === 'moved') return revise()
          void submit({
            action: 'approve',
            saveCheck: new FormData(e.currentTarget).has('saveCheck'),
          })
        }}
      >
        {status === 'checking' && (
          <p role="status">Checking {changes ? 'repositories' : run.branch}…</p>
        )}
        {status === 'error' && <p role="alert">{branch.error}</p>}
        {status === 'moved' && (
          <>
            <p>
              {changes
                ? 'Updated repositories · ' + branch.changed?.join(', ')
                : `${run.branch} moved from ${run.base.slice(0, 8)} to ${branch.head.slice(0, 8)} since this review was recorded.`}
            </p>
            <p>
              Rebase your branch outside Slopworks and submit the updated revision. This review
              stays open until the replacement is ready.
            </p>
          </>
        )}
        {status === 'published' && (
          <p>
            {changes
              ? 'All changed repositories already point to the reviewed commits.'
              : run.branch + ' already points to this exact commit.'}{' '}
            Confirm to mark the review approved.
          </p>
        )}
        {siblings && (status === 'published' || status === 'ready') && (
          <p>Other open changes may need a rebase and a new review after release.</p>
        )}
        {status === 'ready' && (
          <>
            {changes ? (
              <div className="joint-review">
                <p>
                  {release} in the order below. Each repository is updated separately. If a step
                  fails, retry approval to finish the remaining repositories.
                </p>
                {changes.map((r) => (
                  <div key={r.id}>
                    <strong>
                      {r.key} · {r.branch}
                      {(r.commitCount ?? 0) > 1 && ' · ' + r.commitCount + ' commits'}
                    </strong>
                    <code>
                      {r.published && 'Applied · '}
                      {r.base.slice(0, 8)} → {r.candidate?.slice(0, 8)}
                    </code>
                    {r.verification && (
                      <small>{r.verification.observations.length} observations</small>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <>
                <p>
                  Fast-forward <b>{project.name}</b> on <b>{run.branch}</b> to the exact commit
                  shown here.{' '}
                  {(run.commitCount ?? 0) > 1 &&
                    `All ${run.commitCount} commits will land together. The diff shows their combined changes. `}
                  {project.github
                    ? 'An isolated job will push this commit to GitHub. Repository automations may run.'
                    : 'This changes files locally and does not push.'}
                </p>
                <div className="grid gap-2 wrap-anywhere">
                  <code>{project.path}</code>
                  <p>
                    {run.branch} · {run.base.slice(0, 8)} → <code>{run.candidate}</code>
                  </p>
                </div>
              </>
            )}
            {limited && !report?.manual && !manual && <p className="caution">{coverage}</p>}
            {!report?.observations.length && (
              <p>{report ? 'No automated checks ran.' : 'Check results unavailable.'}</p>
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
            {report?.manual && (
              <p>
                <b>Manual review</b> · {report.manual}
              </p>
            )}
            {manual > 0 && (
              <p>
                <b>Check by eye</b> ·{' '}
                {manual === 1 ? 'One requirement has' : manual + ' requirements have'} only a
                visibility check. Inspect the result in both views before approving.
              </p>
            )}
            {!checksFailed(report) &&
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
            {run.repository && <p>Check the diff for added and deleted files before publishing.</p>}
          </>
        )}
        <div className="end">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          {label && (
            <Button type="submit" disabled={blocked}>
              {label}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}

export function Feedback({
  run,
  state,
  blocked,
  submit,
  close,
  reject,
  attach,
  device,
  playback,
  start,
}: Props & {
  attach?: import('./ChatWorkspace').AttachMark
  reject: boolean
  device?: View
  playback: boolean
  start: number
}) {
  const note = reject ? undefined : run.changeRequest
  const previous = note?.region ?? note?.moment
  const view = previous?.device ?? device
  const video = previous ? 'seconds' in previous : playback
  const [mark, setMark] = useState<Region | Moment | undefined>(previous)
  const [cue, setCue] = useState(note?.moment?.seconds ?? start)
  const [reason, setReason] = useState(note?.text ?? '')
  const moment = mark && 'seconds' in mark ? mark : undefined
  const region = mark && 'width' in mark ? mark : undefined
  const task = state.tasks?.find((t) => t.id === run.task && t.review === run.id)
  const agents = (state.agents ?? []).filter((a) => !task || a === task.agent)
  const [choice, setAgent] = useState(agents.at(0))
  const agent = agents.find((a) => a === choice)
  const label = reject ? 'Reject change' : agent ? 'Send to ' + agentNames[agent] : 'Save feedback'
  return (
    <Modal title={reject ? 'Reject this change' : 'Request changes'} close={close}>
      <form
        className={reject ? undefined : 'redirect-form'}
        onSubmit={(e) => {
          e.preventDefault()
          if (reject) return void submit({ action: 'reject', reason })
          if (agent) return void submit({ action: 'send', agent, reason, mark })
          void submit({ action: 'feedback', reason, region, moment })
        }}
      >
        {!reject && view && (
          <div className="region-editor">
            <div className="between">
              <strong>
                {view[0].toUpperCase() + view.slice(1)} · After · v{run.revision}
              </strong>
              {(video || region) && (
                <button
                  className="plain"
                  type="button"
                  onClick={() =>
                    setMark(mark ? undefined : { device: view, seconds: Number(cue.toFixed(2)) })
                  }
                >
                  {region ? 'Clear selection' : moment ? 'Remove frame' : 'Attach frame'}
                </button>
              )}
            </div>
            {video ? (
              <Recording id={run.id} device={view} start={cue} onTime={setCue} />
            ) : (
              <RegionPreview id={run.id} device={view} region={region} onChange={setMark} />
            )}
            <p aria-live="polite">
              {moment
                ? 'Attached frame at ' + moment.seconds.toFixed(2) + 's'
                : video
                  ? 'Pause to attach a frame · ' + cue.toFixed(2) + 's'
                  : region
                    ? `Selected ${region.width} × ${region.height} px at (${region.x}, ${region.y})`
                    : 'Tap or drag to mark an area (optional).'}
            </p>
          </div>
        )}
        <label>
          {reject ? 'Reason for rejection (optional)' : 'What should change?'}
          <Textarea
            autoFocus={reject}
            required={!reject}
            value={reason}
            maxLength={1200}
            onChange={(e) => setReason(e.target.value)}
            placeholder={
              reject ? 'Your feedback stays in review history.' : 'Keep the layout, but…'
            }
          />
        </label>
        {!reject && !!state.agents?.length && (
          <label className="feedback-agent">
            Recipient
            <select value={agent ?? ''} onChange={(e) => setAgent(agents[e.target.selectedIndex])}>
              {agents.map((a) => (
                <option key={a} value={a}>
                  {agentNames[a]}
                </option>
              ))}
              <option value="">Save feedback only</option>
            </select>
          </label>
        )}
        {!reject && !state.agents?.length && state.access !== 'phone' && (
          <p>
            {state.cloud
              ? 'Save feedback here, then copy it to your coding tool. You can import the next commit with Update.'
              : 'Copy the saved feedback to your coding tool. It includes the command to send back a revision.'}
          </p>
        )}
        <div className="end">
          <Button variant="outline" type="button" onClick={close}>
            Cancel
          </Button>
          {!reject && attach && agent && mark && !reason ? (
            <Button
              type="button"
              disabled={blocked}
              onClick={() => {
                attach({ run, mark })
                close()
              }}
            >
              Attach to chat
            </Button>
          ) : (
            <Button type="submit" disabled={blocked || (!reject && !reason.trim())}>
              {label}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
