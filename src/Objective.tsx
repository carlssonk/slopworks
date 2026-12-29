import { useEffect, useRef, useState } from 'react'
import { Messages, type Turn } from './Planning'
import { ArrowUp, Camera, Ellipsis, MessagesSquare, Sparkles, Paperclip } from 'lucide-react'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { request } from './request'
import { goalLimit, type Project } from './model'

export function GoalLength({ text, limit = goalLimit }: { text: string; limit?: number }) {
  const size = text.trim().length
  const excess = size - limit
  if (excess > 0)
    return (
      <p role="alert">
        Shorten the prompt by {excess.toLocaleString()} {excess === 1 ? 'character' : 'characters'}{' '}
        to fit the {limit.toLocaleString()}
        -character limit. Your full text is still here.
      </p>
    )
  return size >= Math.min(1000, limit * 0.8) ? (
    <p>
      {size.toLocaleString()} / {limit.toLocaleString()} characters
    </p>
  ) : null
}

export function TaskDescription({
  text,
  discussed,
  edit,
  setEdit,
  save,
  disabled,
}: {
  text: string
  discussed: boolean
  edit?: string
  setEdit: (value?: string) => void
  save: (value: string) => void
  disabled: boolean
}) {
  return (
    <section className="task-description" aria-label="Task description">
      <div className="between">
        <h2>Task description</h2>
        {edit === undefined && (discussed || !!text.trim()) && (
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setEdit(text)}>
            {text.trim() ? 'Edit' : 'Write task'}
          </Button>
        )}
      </div>
      {edit !== undefined ? (
        <>
          <Textarea
            autoFocus
            aria-label="Edit task description"
            value={edit}
            onChange={(e) => setEdit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setEdit()
              }
            }}
          />
          <div className="end">
            <Button size="sm" variant="ghost" onClick={() => setEdit()}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={disabled || !edit.trim() || edit.trim().length > goalLimit}
              onClick={() => save(edit.trim())}
            >
              Save
            </Button>
          </div>
        </>
      ) : text.trim() ? (
        <div className="task-copy">{text.trim()}</div>
      ) : (
        <p>
          {discussed
            ? 'Tell the agent what you want to change to create a task description.'
            : 'Your first message can be the task. If you chat first, the description will take shape here.'}
        </p>
      )}
      <GoalLength text={edit ?? text} />
    </section>
  )
}

type Draft = {
  goal: string
  assumption: string
  questions: string[]
}
// A hosted inspection can take longer than one browser request. Only the
// initial POST dispatches work. Cancel the handoff when the owner leaves the conversation.
async function askPlanner(path: string, input: object, signal: AbortSignal, hosted: boolean) {
  if (!hosted) return request(path, input, signal)
  const { ticket } = await request(path, input)
  if (!ticket) throw Error('Could not start planning. Refresh the page and try again.')
  const session = path + '/' + ticket
  const stop = () => {
    void request(session, { cancel: true }).catch(() => {})
  }
  if (signal.aborted) {
    stop()
    signal.throwIfAborted()
  }
  const leave = () => {
    navigator.sendBeacon(
      '/api/' + session,
      new Blob([JSON.stringify({ cancel: true })], { type: 'application/json' }),
    )
  }
  window.addEventListener('pagehide', leave)
  signal.addEventListener('abort', stop, { once: true })
  try {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      signal.throwIfAborted()
      const reply = await request(session, {}, signal)
      if (!reply.ticket) return reply
    }
  } catch (e) {
    if (!signal.aborted) stop()
    throw e
  } finally {
    window.removeEventListener('pagehide', leave)
    signal.removeEventListener('abort', stop)
  }
}

export function Objective({
  hosted = false,
  project,
  guidanceVersion,
  agent,
  goal,
  replace,
  pending,
  active,
  quick,
  locked,
  turns,
  setTurns,
  message,
  setMessage,
  saved,
  initialEvidence = '',
}: {
  hosted?: boolean
  quick: boolean
  locked: boolean
  active: boolean
  turns: Turn[]
  setTurns: (t: Turn[]) => void
  message: string
  setMessage: (text: string) => void
  saved: boolean
  project: Project
  guidanceVersion: string
  agent: string
  goal: string
  replace: (goal: string) => void
  initialEvidence?: string
  pending: (busy: boolean) => void
}) {
  const log = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [undo, setUndo] = useState<{ before: string; after: string }>()
  const [evidence, setEvidence] = useState(initialEvidence)
  const [draft, setDraft] = useState<Draft>()
  const [answers, setAnswers] = useState<string[]>([])
  const [busy, setBusy] = useState<false | 'preview' | 'draft' | 'chat'>(false)
  const [preview, setPreview] = useState<{ id: string; base: string }>()
  const [share, setShare] = useState(false)
  const screenshot = share ? preview?.id : undefined
  const canPreview =
    !hosted &&
    !project.repository &&
    (!project.runner || (project.runner.kind === 'browser' && !project.runner.web))
  const previewPath = 'projects/' + project.id + '/preview'
  const [error, setError] = useState('')
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    setDraft(undefined)
    setAnswers([])
    setError('')
    if (busy === 'draft' || busy === 'chat') abort.current?.abort()
  }, [project.version, guidanceVersion, agent, goal, evidence])
  useEffect(() => () => abort.current?.abort(), [])
  const canSend =
    !locked &&
    !busy &&
    !draft &&
    !!message.trim() &&
    message.trim().length <= goalLimit &&
    goal.trim().length <= goalLimit
  const deciding = active && (!!busy || !!draft)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, busy, draft?.questions.length, active])
  useEffect(() => {
    pending(deciding)
    return () => pending(false)
  }, [deciding, pending])
  async function ask(action: 'preview' | 'interview' | 'improve' | 'chat') {
    setMore(false)
    const capture = action === 'preview'
    const interview = action === 'interview'
    abort.current?.abort()
    const c = new AbortController()
    abort.current = c
    setError('')
    setBusy(capture ? 'preview' : action === 'chat' ? 'chat' : 'draft')
    try {
      if (capture) {
        const result = await request(
          previewPath,
          { version: project.version ?? project.id, agent },
          c.signal,
        )
        if (!c.signal.aborted) {
          setPreview(result)
          setShare(false)
        }
        return
      }
      const data = await askPlanner(
        'projects/' + project.id + '/refine',
        {
          goal: quick && action === 'chat' ? '' : goal.trim(),
          message: action === 'chat' ? message.trim() : undefined,
          history: turns.slice(-12),
          criteria: '',
          evidence,
          screenshot,
          agent,
          interview,
          version: project.version ?? project.id,
          answers: interview
            ? []
            : (draft?.questions.map((question, i) => ({ question, answer: answers[i] ?? '' })) ??
              []),
        },
        c.signal,
        hosted,
      )
      if (!c.signal.aborted) {
        if (action === 'chat') {
          setDraft(undefined)
          setTurns([...turns, { question: message.trim(), reply: data.reply }])
          setMessage('')
          if (data.goal && (quick || data.goal !== goal)) {
            setUndo({ before: quick ? '' : goal, after: data.goal })
            replace(data.goal)
          } else setUndo(undefined)
          requestAnimationFrame(() => composer.current?.focus({ preventScroll: true }))
        } else setDraft(data)
        setAnswers([])
      }
    } catch (e) {
      if (!c.signal.aborted) setError((e as Error).message)
    } finally {
      if (abort.current === c) {
        setBusy(false)
      }
    }
  }
  return (
    <fieldset className="objective-tools" disabled={!active || locked} hidden={!active}>
      <div className="planning-log" ref={log} role="log" aria-label="Planning conversation">
        {!turns.length && !busy && !draft && (
          <div className="planning-intro">
            <MessagesSquare />
            <h2>Talk through a change</h2>
            <p>
              {hosted || agent === 'Codex' || agent === 'Claude Code'
                ? 'Chat can inspect the repository and run tools in a disposable checkout. Start the task when you’re ready to make changes.'
                : 'Ask a question, explore an idea, or describe a task and start it right away.'}
            </p>
          </div>
        )}
        <Messages turns={turns} />
        {undo && !message.trim() && goal === undo.after && (
          <div className="row">
            <span>Task description updated</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                replace(undo.before)
                setUndo(undefined)
              }}
            >
              Undo
            </Button>
          </div>
        )}
        {busy === 'chat' && <div className="planning-question">{message}</div>}
        {busy && (
          <div className="between">
            <span role="status">
              {busy === 'preview'
                ? 'Running local checks and capturing both views…'
                : hosted
                  ? `Waiting for ${agent} to inspect the repository…`
                  : 'Examining the project…'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {draft && (
          <div className="objective-draft">
            <p>{draft.assumption}</p>
            {draft.questions.length > 0 ? (
              <>
                {draft.questions.map((q, i) => (
                  <label key={i}>
                    {q}
                    <Textarea
                      disabled={!!busy}
                      maxLength={600}
                      value={answers[i] ?? ''}
                      onChange={(e) => {
                        const next = [...answers]
                        next[i] = e.target.value
                        setAnswers(next)
                      }}
                      placeholder="Leave blank to let the agent choose"
                    />
                  </label>
                ))}
                <div className="row">
                  <Button size="sm" disabled={!!busy} onClick={() => ask('improve')}>
                    Draft prompt
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!busy}
                    onClick={() => setDraft(undefined)}
                  >
                    Keep original
                  </Button>
                </div>
              </>
            ) : (
              <>
                <label>
                  Proposed outcome
                  <Textarea
                    value={draft.goal}
                    onChange={(e) => setDraft({ ...draft, goal: e.target.value })}
                  />
                </label>
                <GoalLength text={draft.goal} />
                <div className="row">
                  <Button
                    size="sm"
                    disabled={!!busy || !draft.goal.trim() || draft.goal.trim().length > goalLimit}
                    onClick={() => {
                      replace(draft.goal)
                      setDraft(undefined)
                    }}
                  >
                    Use prompt
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!busy}
                    onClick={() => setDraft(undefined)}
                  >
                    Keep original
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <div className="planning-composer">
        <div className="planning-input">
          <Textarea
            ref={composer}
            autoFocus
            aria-label="Planning message"
            placeholder={
              turns.length || !quick
                ? 'Ask a follow-up or refine the task…'
                : 'Ask a question or describe a change…'
            }
            value={message}
            readOnly={!!busy}
            onChange={(e) => {
              setDraft(undefined)
              setAnswers([])
              setMessage(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (canSend) void ask('chat')
              }
            }}
          />
        </div>
        {!quick && <GoalLength text={message} />}
        <div className="planning-actions">
          <div className="row">
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={evidenceOpen}
              onClick={() => setEvidenceOpen(!evidenceOpen)}
            >
              <Paperclip size={14} />
              {evidence.trim() || screenshot ? 'Evidence attached' : 'Add evidence'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="More planning options"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              <Ellipsis />
            </Button>
          </div>
          <div className="row">
            <span>Send to chat</span>
            <Button
              size="icon"
              aria-label="Send message"
              disabled={!canSend}
              onClick={() => ask('chat')}
            >
              <ArrowUp />
            </Button>
          </div>
        </div>
        {more && (
          <div className="planning-options">
            <p>
              One call to {agent} per message. {saved && 'Draft and chat saved in this browser.'}
            </p>
            <div className="row wrap">
              {!!goal.trim() && (quick || !message.trim()) && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy || goal.trim().length > goalLimit}
                    onClick={() => ask('improve')}
                  >
                    <Sparkles size={15} />
                    Improve prompt
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy || goal.trim().length > goalLimit}
                    onClick={() => ask('interview')}
                  >
                    <MessagesSquare size={15} />
                    Interview me
                  </Button>
                </>
              )}
              {(turns.length > 0 || goal || message) && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() => {
                    if (!window.confirm('Clear this draft, conversation and evidence?')) return
                    setMore(false)
                    setEvidenceOpen(false)
                    setTurns([])
                    setMessage('')
                    replace('')
                    setUndo(undefined)
                    setEvidence('')
                    setPreview(undefined)
                    setShare(false)
                    setDraft(undefined)
                    setError('')
                  }}
                >
                  Clear draft
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="planning-evidence" hidden={!evidenceOpen}>
          {canPreview && !preview && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => ask('preview')}>
              <Camera size={15} /> Preview app
            </Button>
          )}
          {canPreview && preview && (
            <div className="objective-draft">
              <div className="between">
                <strong>Original · {preview.base.slice(0, 8)}</strong>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() => {
                    setShare(false)
                    setPreview(undefined)
                  }}
                >
                  Remove preview
                </Button>
              </div>
              <a
                href={'/api/' + previewPath + '/' + preview.id}
                target="_blank"
                rel="noreferrer"
                title="Open full-size screenshots"
              >
                <img
                  className="w-full rounded-md"
                  src={'/api/' + previewPath + '/' + preview.id}
                  alt="Original app on desktop and mobile"
                  onError={() => {
                    setShare(false)
                    setPreview(undefined)
                    setError('Preview unavailable. Preview the app again.')
                  }}
                />
              </a>
              <div className="profile-files">
                <label>
                  <input
                    type="checkbox"
                    checked={share}
                    disabled={!!busy}
                    onChange={(e) => setShare(e.target.checked)}
                  />
                  Share screenshots with {agent}
                </label>
              </div>
              <p>
                Preview stays local until you share it. Sharing includes these views in chat,
                interviews, drafts and this build. A separate review may compare verified before and
                after screenshots and use one more call.
              </p>
              {screenshot && <input type="hidden" name="screenshot" value={screenshot} />}
            </div>
          )}
          <label>
            Reproduction steps, report or log excerpt
            <Textarea
              value={evidence}
              maxLength={6000}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="What happened? Which interaction, device or release was affected?"
            />
          </label>
          <label>
            Import a local crash report
            <input
              type="file"
              accept=".txt,.log,.json,.ips,text/plain,application/json"
              onChange={async (event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                try {
                  const text = await file.slice(0, 24000).text()
                  if (text.includes('\0')) throw Error()
                  setEvidence(text.slice(0, 6000))
                  if (text.length > 6000)
                    setError(
                      'Only the first 6,000 characters were imported. Edit the excerpt before sharing.',
                    )
                } catch {
                  setError('Choose a readable text report.')
                }
              }}
            />
          </label>
          <p>
            Replaces this excerpt locally. Inspect and redact it before sending a message,
            requesting a draft or starting.
          </p>
          <p>
            Remove secrets and personal data. {agent} receives this text during chat, refinement and
            the run. Slopworks saves submitted evidence{' '}
            {hosted ? 'in hosted run history' : 'locally with the run'}. Review the task description
            before starting. It becomes the commit message.
          </p>
        </div>
        {project.shareRuntime && (
          <p>Refinement and building run project checks and share the app output.</p>
        )}
        <input type="hidden" name="evidence" value={evidence} />
      </div>
    </fieldset>
  )
}
