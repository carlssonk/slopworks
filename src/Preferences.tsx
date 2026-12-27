import { useState } from 'react'
import { Bookmark, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from './shared'
import { request } from './request'
import { projectSuggestions, type Project, type State } from './model'

export function AppliedPreferences({
  rules,
  upcoming = false,
}: {
  rules?: string[]
  upcoming?: boolean
}) {
  if (!rules?.length) return null
  return (
    <details>
      <summary>
        {upcoming ? 'Project preferences' : 'Preferences used'} · {rules.length}
      </summary>
      <ul className="list-disc pl-5 text-sm">
        {rules.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </details>
  )
}

type Draft = { text: string; version: number; id?: string; source?: string; example?: string }
export function Preferences({
  state,
  project,
  source,
  close,
  refresh,
}: {
  state: State
  project: Project
  source?: string
  close: () => void
  refresh: () => Promise<void>
}) {
  const book = state.preferences?.[project.id] ?? { version: 0, rules: [] }
  const { version, rules } = book
  const suggestions = projectSuggestions(state, project.id)
  function propose(e: (typeof suggestions)[number]): Draft {
    return {
      version,
      source: e.source,
      example: e.text,
      text: e.text.length <= 240 ? e.text.replace(/\s+/g, ' ') : '',
    }
  }
  const [draft, setDraft] = useState<Draft | undefined>(() => {
    const match = source && suggestions.find((e) => e.sources.includes(source))
    return match ? propose(match) : undefined
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [limit, setLimit] = useState(3)
  const [deleting, setDeleting] = useState('')
  async function change(input: object) {
    setBusy(true)
    setError('')
    try {
      await request('projects/' + project.id + '/preferences', { version, ...input })
      await refresh()
      setDraft(undefined)
      setDeleting('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function edit(value?: Draft) {
    setDraft(value)
    setDeleting('')
    setError('')
  }
  return (
    <Modal title="Visual preferences" close={close}>
      <p className="text-sm">
        Saved preferences guide future builders and visual reviewers for{' '}
        <strong>{project.name}</strong>. Your current request takes priority.
      </p>
      {error && (
        <p role="alert" className="profile-error">
          {error}
        </p>
      )}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void change({
              version: draft.version,
              action: draft.id ? 'edit' : 'add',
              id: draft.id,
              source: draft.source,
              text: draft.text,
            })
          }}
        >
          {draft.example && (
            <div>
              <strong className="text-sm">From your review</strong>
              <p className="quote">{draft.example}</p>
            </div>
          )}
          <label>
            What should agents remember?
            <Textarea
              autoFocus
              required
              maxLength={240}
              placeholder="Keep primary actions within thumb reach on mobile."
              value={draft.text}
              onChange={(e) =>
                setDraft({ ...draft, text: e.target.value.replace(/[\r\n\t]+/g, ' ') })
              }
            />
          </label>
          <p>Describe the result you want next time. Leave out secrets and one-off details.</p>
          <div className="end">
            <Button variant="outline" disabled={busy} onClick={() => edit()}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !draft.text.trim()}>
              Save preference
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="between">
            <strong>Saved · {rules.length}/12</strong>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || rules.length >= 12}
              onClick={() => edit({ version, text: '' })}
            >
              <Plus size={15} />
              Add preference
            </Button>
          </div>
          {rules.map((rule) => {
            const example =
              rule.source &&
              state.runs.find(
                (r) => r.project === project.id && r.id === rule.source?.split('/')[0],
              )
            return (
              <div key={rule.id} className="preference-item">
                <strong className="text-sm">{rule.text}</strong>
                {example && (
                  <p>
                    {rule.source?.split('/')[1]} · {example.goal} · v{example.revision}
                  </p>
                )}
                <div className="end">
                  {deleting === rule.id ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting('')}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void change({ action: 'remove', id: rule.id })}
                      >
                        Confirm removal
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => edit({ version, id: rule.id, text: rule.text })}
                      >
                        <Pencil size={14} />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setDeleting(rule.id)}
                      >
                        <Trash2 size={14} />
                        Remove
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
          <hr />
          <div>
            <strong>From your reviews</strong>
            <p className="text-sm mt-1">
              {suggestions.length
                ? 'Review an example and rewrite it as a preference. Only saved preferences guide future work.'
                : 'Your approvals, redirects and rejections will appear here as suggestions.'}
            </p>
          </div>
          {suggestions.slice(0, limit).map((e) => (
            <div key={e.source} className="preference-item">
              <p>
                {e.kind} · {e.sources.length > 1 ? e.sources.length + ' times' : 'v' + e.revision}
                {e.kind !== 'Approved' && ' · ' + e.goal}
              </p>
              <strong className="text-sm">{e.text}</strong>
              <div className="end">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void change({ action: 'dismiss', source: e.source })}
                >
                  Dismiss
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || rules.length >= 12}
                  onClick={() => edit(propose(e))}
                >
                  <Bookmark size={14} />
                  Review suggestion
                </Button>
              </div>
            </div>
          ))}
          {suggestions.length > limit && (
            <Button variant="ghost" onClick={() => setLimit(limit + 5)}>
              Show more
            </Button>
          )}
        </>
      )}
    </Modal>
  )
}
