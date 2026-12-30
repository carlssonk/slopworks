import { useEffect, useRef, useState } from 'react'
import { FileSearch } from 'lucide-react'
import type { ContextPlan } from './model'
import { goalLimit } from './model'
import { inspectRequest } from './request'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'

function countFiles(n: number) {
  return n + (n === 1 ? ' file' : ' files')
}

export function ContextFiles({ plan }: { plan: ContextPlan }) {
  return (
    <div className="mapped-files">
      <p>
        {countFiles(plan.scanned)} scanned at <code>{plan.base.slice(0, 8)}</code> · Entry{' '}
        <code>{plan.entry}</code>
      </p>
      {plan.runtime && (
        <div>
          <strong>Compared with source alone</strong>
          <p>
            {plan.runtime.matched.length
              ? 'Matching controls · ' + plan.runtime.matched.join(', ')
              : 'No matching control identifiers.'}
          </p>
          {plan.runtime.added.length > 0 && <p>Added · {plan.runtime.added.join(', ')}</p>}
          {plan.runtime.omitted.length > 0 && <p>Omitted · {plan.runtime.omitted.join(', ')}</p>}
          {!plan.runtime.added.length && !plan.runtime.omitted.length && (
            <p>Same reference files.</p>
          )}
        </div>
      )}
      {(['edit', 'read', 'guide'] as const).map((access) => {
        const files = plan.files.filter((file) => file.access === access)
        if (!files.length) return null
        return (
          <div key={access}>
            <strong>
              {{ edit: 'Editable', read: 'Read-only excerpts', guide: 'Guidance' }[access]} ·{' '}
              {files.length}
            </strong>
            <ul>
              {files.map((file) => (
                <li key={file.path}>
                  <code>
                    {file.path}
                    {file.line ? ':' + file.line : ''}
                  </code>
                  <p>
                    {file.test ? 'Test · ' : ''}
                    {file.reason}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {plan.check && (
        <p>
          Configured check · <code>{plan.check.join(' ')}</code>
        </p>
      )}
      {plan.files.some((f) => f.test) && (
        <p>Test files provide context. Only configured checks run.</p>
      )}
    </div>
  )
}

export function FindProjectFiles({
  path,
  base,
  entry,
  staticSite,
  hosted,
  readOnly,
  apply,
}: {
  path: string
  base: string
  entry: string
  hosted: boolean
  staticSite: boolean
  readOnly: string[]
  apply: (editable: string[], contextFiles: string[]) => void
}) {
  const [goal, setGoal] = useState('')
  const [plan, setPlan] = useState<ContextPlan>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [applied, setApplied] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    setPlan(undefined)
    return () => controller.current?.abort()
  }, [readOnly])
  async function find() {
    if (!goal.trim() || busy) return
    const c = new AbortController()
    controller.current = c
    setBusy(true)
    setPlan(undefined)
    setApplied(false)
    setError('')
    try {
      const data = await inspectRequest(
        'projects/discover',
        { path, base, goal, entry, staticSite, readOnly },
        c.signal,
        hosted,
      )
      if (!c.signal.aborted) setPlan(data)
    } catch (e) {
      if (!c.signal.aborted) setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="context-panel">
      <summary>
        <FileSearch size={15} /> Find files for a task
      </summary>
      <p>
        Scan eligible source and test files in this commit, including unselected files. No agent
        call or permission change.
      </p>
      <label>
        Example prompt
        <Input
          value={goal}
          disabled={busy}
          maxLength={goalLimit}
          placeholder="Make Join reject blank codes"
          onChange={(e) => {
            setGoal(e.target.value)
            setPlan(undefined)
            setError('')
            setApplied(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void find()
            }
          }}
        />
      </label>
      <Button size="sm" variant="outline" disabled={busy || !goal.trim()} onClick={find}>
        {busy ? 'Scanning…' : hosted ? 'Scan project' : 'Scan locally'}
      </Button>
      {error && <p role="alert">{error}</p>}
      {plan && (
        <>
          <ContextFiles plan={plan} />
          <p>
            Replace the draft edit and read-only lists with these suggestions. Review the selections
            before saving.
          </p>
          <Button
            size="sm"
            onClick={() => {
              apply(
                plan.files.filter((f) => f.access === 'edit').map((f) => f.path),
                plan.files.filter((f) => f.access === 'read').map((f) => f.path),
              )
              setPlan(undefined)
              setApplied(true)
            }}
          >
            Use suggested files
          </Button>
        </>
      )}
      {applied && <p role="status">Draft updated. Save project settings to apply permissions.</p>}
    </details>
  )
}
