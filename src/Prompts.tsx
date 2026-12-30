import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { request } from './request'

export type SentPrompt = {
  label: string
  prompt: string
  continued?: boolean
  image?: boolean
  format?: boolean
}
export type PromptPreview = {
  prompt: string
  continued: boolean
  image: boolean
  // Parts that only exist once the task runs.
  later: string[]
}

function Prompt({ item }: { item: Omit<SentPrompt, 'label'> }) {
  return (
    <>
      {item.continued && <p>Sent as the next message in the same conversation.</p>}
      <pre className="prompt-text" tabIndex={0}>
        {item.prompt}
      </pre>
      {item.image && <p>One image was attached.</p>}
      {item.format && <p>A fixed answer format was sent with it.</p>}
    </>
  )
}

// What a finished or running task sent, loaded when opened.
export function SentPrompts({ run }: { run: string }) {
  const [items, setItems] = useState<SentPrompt[]>()
  const [error, setError] = useState('')
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) return
        setError('')
        request('runs/' + run + '/prompts').then(setItems, (e: Error) => setError(e.message))
      }}
    >
      <summary>Exact prompts</summary>
      {error && <p role="alert">{error}</p>}
      {items && !items.length && <p>No prompt was recorded for this run.</p>}
      {items?.map((item, i) => (
        <div key={i}>
          <strong>{item.label}</strong>
          <Prompt item={item} />
        </div>
      ))}
    </details>
  )
}

// What starting the task now would send. Any change to the form clears it.
export function PromptCheck({
  agent,
  body,
  disabled,
}: {
  agent: string
  body: (data: FormData) => object
  disabled: boolean
}) {
  const [preview, setPreview] = useState<PromptPreview>()
  const [error, setError] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const latest = useRef(0)
  const clear = () => {
    latest.current++
    setPreview(undefined)
    setError('')
  }
  useEffect(() => {
    const form = button.current?.form
    form?.addEventListener('input', clear)
    return () => form?.removeEventListener('input', clear)
  }, [])
  async function show(form: HTMLFormElement) {
    clear()
    const id = latest.current
    try {
      const result: PromptPreview = await request('prompt', body(new FormData(form)))
      if (id === latest.current) setPreview(result)
    } catch (e) {
      if (id === latest.current) setError((e as Error).message)
    }
  }
  return (
    <details className="objective-options">
      <summary>Exact prompt</summary>
      <div>
        <p>
          This is everything Slopworks sends. {agent} adds its own system prompt and reads your
          instruction files, as it does in the terminal.
        </p>
        <Button
          ref={button}
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={(e) => void show(e.currentTarget.form!)}
        >
          Show prompt
        </Button>
        {error && <p role="alert">{error}</p>}
        {preview && (
          <>
            <Prompt item={preview} />
            {preview.later.map((text) => (
              <p key={text}>Added when the task runs: {text}</p>
            ))}
          </>
        )}
      </div>
    </details>
  )
}
