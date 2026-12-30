import { useState } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { Run } from './model'

// Earlier answers and replies, oldest first.
export function Discussion({ run }: { run: Run }) {
  return run.discussion?.map((turn, i) => (
    <div key={i}>
      <p>{turn.answer}</p>
      <p>
        <b>You</b> {turn.reply}
      </p>
    </div>
  ))
}

export function AnswerCard({
  run,
  project,
  blocked,
  sending,
  reply,
  dismiss,
}: {
  run: Run
  project: string
  blocked?: string
  sending: boolean
  reply: (text: string) => Promise<unknown>
  dismiss: () => void
}) {
  const [text, setText] = useState('')
  const ready = !!text.trim() && !sending && !blocked
  const submit = () => {
    if (ready) void reply(text.trim())
  }
  return (
    <section className="card failure answer">
      <div className="between">
        <div className="row">
          <MessageCircle />
          {run.provider} replied · {project}
        </div>
        <button
          className="icon"
          title="Dismiss"
          aria-label="Dismiss reply"
          disabled={sending}
          onClick={dismiss}
        >
          <X />
        </button>
      </div>
      <strong>{run.goal}</strong>
      {run.feedback && (
        <p>
          <b>You</b> {run.feedback}
        </p>
      )}
      <Discussion run={run} />
      <p>{run.answer}</p>
      <Textarea
        className="mt-3 min-h-16"
        aria-label="Reply to the agent"
        placeholder="Reply…"
        maxLength={1200}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          submit()
        }}
      />
      <div className="recovery">
        <Button size="sm" disabled={!ready} onClick={submit}>
          Reply
        </Button>
        <span>{blocked ?? 'No files were changed.'}</span>
      </div>
    </section>
  )
}
