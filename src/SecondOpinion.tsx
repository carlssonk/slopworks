import { hasMedia } from './verification'
import { useEffect, useRef, useState } from 'react'
import { Button } from './components/ui/button'
import { inspectRequest } from './request'
import { secondReviewer, type Run, type SecondOpinion, type State } from './model'

// Keep the request alive while the owner switches between the recording,
// diff and Checks. A second tab also sees the pending request via /api/state.
export function useSecondOpinion(run: Run, state: State) {
  const [result, setResult] = useState<SecondOpinion>()
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    setError('')
    setResult(undefined)
    setAsking(false)
    return () => {
      controller.current?.abort()
      controller.current = null
    }
  }, [run.id])
  const reviewer = secondReviewer(run)
  const agent =
    reviewer && (!state.opinionAgents || state.opinionAgents.includes(reviewer))
      ? reviewer
      : undefined
  const saved = run.secondOpinion ?? (result?.candidate === run.candidate ? result : undefined)
  const pending = !saved && (asking || !!state.pendingOpinions?.includes(run.id))
  async function ask(screenshots: boolean) {
    if (!agent || pending || saved || controller.current) return
    const c = new AbortController()
    controller.current = c
    setAsking(true)
    setError('')
    try {
      const answer = await inspectRequest(
        'runs/' + run.id + '/opinion',
        { agent, candidate: run.candidate, screenshots },
        c.signal,
        !!state.cloud,
      )
      if (!c.signal.aborted) setResult(answer)
    } catch (e) {
      if (!c.signal.aborted) setError((e as Error).message)
    } finally {
      if (controller.current === c) {
        controller.current = null
        setAsking(false)
      }
    }
  }
  return {
    agent,
    saved,
    ask,
    pending,
    error,
    cancel: asking ? () => controller.current?.abort() : undefined,
  }
}

export function OpinionPanel({
  run,
  opinion,
  actionable,
  locked,
  revise,
}: {
  run: Run
  opinion: ReturnType<typeof useSecondOpinion>
  actionable: boolean
  locked: boolean
  revise: (text: string) => void
}) {
  const [screenshots, setScreenshots] = useState(false)
  const { agent, saved, ask, pending, error, cancel } = opinion
  if (saved)
    return (
      <div className="opinion" role="status">
        <strong>
          {saved.agent} · {saved.verdict === 'concern' ? 'Concern' : 'No concern found'}
        </strong>
        <p>{saved.finding}</p>
        <p>
          <b>Suggested test</b> {saved.check}
        </p>
        <span className="text-xs">
          Second opinion on {saved.candidate.slice(0, 8)}
          {saved.screenshots ? ' · Screenshots included' : ''}
        </span>
        {actionable && saved.verdict === 'concern' && (
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() =>
              revise(
                'Investigate this concern and address it if confirmed. ' +
                  saved.finding +
                  '\n\nSuggested test: ' +
                  saved.check,
              )
            }
          >
            Draft revision
          </Button>
        )}
      </div>
    )
  if (!agent || !actionable) return null
  if (pending)
    return (
      <div className="opinion">
        <span role="status">
          {agent} is reviewing {run.candidate?.slice(0, 8)}…
        </span>
        {cancel && (
          <Button size="sm" variant="outline" onClick={cancel}>
            Cancel second opinion
          </Button>
        )}
      </div>
    )
  return (
    <details className="opinion" open={error ? true : undefined}>
      <summary>Second opinion from {agent}</summary>
      <p>
        One read-only call to your {agent} subscription. Shares the request, feedback, criteria,
        checks, demo steps and up to 60,000 characters of the diff. The earlier verdict and attached
        report stay out of this request.
      </p>
      {hasMedia(run) && (!run.recording || run.recording.kind === 'browser') && (
        <div className="profile-files">
          <label>
            <input
              type="checkbox"
              checked={screenshots}
              onChange={(e) => setScreenshots(e.target.checked)}
            />
            Include before and after screenshots for desktop and mobile
            {run.agentCapture ? ' and the supplemental scene' : ''}
          </label>
        </div>
      )}
      <Button size="sm" variant="outline" disabled={locked} onClick={() => ask(screenshots)}>
        Ask {agent}
      </Button>
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
