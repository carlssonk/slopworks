import { useState } from 'react'
import { Bookmark, Plus } from 'lucide-react'
import { Modal } from './shared'
import { request } from './request'
import { suggestions, type MemoryKind } from './memory'
import { Button } from './components/ui/button'
import { Textarea } from './components/ui/textarea'
import { NativeSelect } from './components/ui/native-select'
import type { State, Project, Run } from './model'

type Draft = { kind: MemoryKind; text: string; id?: string; source?: string; version: number }
export function ProjectMemory({
  project,
  state,
  close,
  refresh,
  open,
}: {
  project: Project
  state: State
  close: () => void
  refresh: () => Promise<void>
  open: (id: string) => void
}) {
  const { rules, version } = state.memory?.[project.id] ?? { version: 0, rules: [] }
  const proposed = suggestions(state, project.id)
  const [draft, setDraft] = useState<Draft>()
  const [error, setError] = useState('')
  const [saving, save] = useState(false)
  const [limit, more] = useState(5)
  async function change(input: object) {
    save(true)
    setError('')
    try {
      await request('projects/' + project.id + '/memory', { version, ...input })
      await refresh()
      setDraft(undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      save(false)
    }
  }
  function origins(sources: string[]) {
    if (!sources.length) return null
    return (
      <details>
        <summary>
          {sources.length === 1 ? 'Source decision' : sources.length + ' source decisions'}
        </summary>
        {sources.map((value) => {
          const [id, event] = value.split('/')
          const r = state.runs.find((run) => run.project === project.id && run.id === id)
          if (!r) return null
          return (
            <div key={value} className="mt-2">
              <p>
                {event} · {r.goal} · v{r.revision}
              </p>
              {r.checks && (
                <Button size="sm" variant="ghost" onClick={() => open(r.id)}>
                  View change
                </Button>
              )}
            </div>
          )
        })}
      </details>
    )
  }
  return (
    <Modal title="Project memory" close={close}>
      <p>
        Confirmed entries go to planners and builders for <strong>{project.name}</strong>. Standing
        goals include them only when you allow preferences. They cannot change access, budgets or
        checks.
      </p>
      {error && <p role="alert">{error}</p>}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void change({ action: draft.id ? 'edit' : 'add', ...draft })
          }}
        >
          <label>
            Remember as
            <NativeSelect
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value as MemoryKind })}
            >
              <option>Guidance</option>
              <option>Good example</option>
              <option>Avoid</option>
            </NativeSelect>
          </label>
          <label>
            What should future changes respect?
            <Textarea
              autoFocus
              maxLength={500}
              required
              value={draft.text}
              onChange={(e) =>
                setDraft({ ...draft, text: e.target.value.replace(/[\r\n\t]+/g, ' ') })
              }
            />
          </label>
          <p>
            Keep this specific to the project. Remove secrets and one-time details before saving.
          </p>
          <div className="end">
            <Button variant="outline" type="button" onClick={() => setDraft(undefined)}>
              Cancel
            </Button>
            <Button disabled={saving || !draft.text.trim()} type="submit">
              Save entry
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="between wrap">
            <strong>Confirmed · {rules.length}/24</strong>
            <Button
              size="sm"
              variant="outline"
              disabled={saving || rules.length >= 24}
              onClick={() => setDraft({ version, kind: 'Guidance', text: '' })}
            >
              <Plus /> Add entry
            </Button>
          </div>
          {rules.map(({ id, kind, text, sources }) => (
            <div key={id} className="preference-item">
              <p>{kind}</p>
              <strong>{text}</strong>
              {origins(sources)}
              <div className="end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDraft({ version, kind, text, id })}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void change({ action: 'remove', id })}
                >
                  Forget
                </Button>
              </div>
            </div>
          ))}
          {!!project.regressions?.length && (
            <div>
              <strong>Saved checks</strong>
              {project.regressions.map((r) => (
                <div className="preference-item" key={r.source}>
                  <b>{r.label}</b>
                  {origins([r.source + '/Approved'])}
                </div>
              ))}
              <p>Remove checks in project settings.</p>
            </div>
          )}
          <strong>From your decisions · {proposed.length}</strong>
          {!proposed.length && (
            <p>
              Feedback, approvals and reported regressions will appear here. Repeated feedback comes
              first.
            </p>
          )}
          {proposed.slice(0, limit).map(({ kind, text, event, sources }) => (
            <div key={sources[0]} className="preference-item">
              <p>
                {event}
                {sources.length > 1 ? ' · ' + sources.length + ' times' : ''}
              </p>
              <strong>{text}</strong>
              {origins(sources)}
              <div className="end">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => void change({ action: 'dismiss', source: sources[0] })}
                >
                  Dismiss
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving || rules.length >= 24}
                  onClick={() =>
                    setDraft({
                      version,
                      kind,
                      text: text.length <= 500 ? text : '',
                      source: sources[0],
                    })
                  }
                >
                  <Bookmark /> Review entry
                </Button>
              </div>
            </div>
          ))}
          {proposed.length > limit && (
            <Button variant="ghost" onClick={() => more(limit + 5)}>
              Show more
            </Button>
          )}
        </>
      )}
    </Modal>
  )
}

export function Outcome({ run, refresh }: { run: Run; refresh: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  return (
    <details className="mt-2 text-sm">
      <summary>
        {run.followup ? 'Follow-up · ' + run.followup.status : 'Did you keep this change?'}
      </summary>
      <form
        className="mt-3 grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          const body = Object.fromEntries(new FormData(e.currentTarget))
          setError('')
          setSaving(true)
          try {
            await request('runs/' + run.id + '/outcome', body)
            await refresh()
          } catch (e) {
            setError((e as Error).message)
          } finally {
            setSaving(false)
          }
        }}
      >
        <label>
          Outcome
          <NativeSelect
            aria-label="Outcome"
            name="status"
            defaultValue={run.followup?.status ?? 'kept'}
          >
            <option value="kept">Kept</option>
            <option value="regression">Caused a regression</option>
            <option value="reverted">Reverted</option>
          </NativeSelect>
        </label>
        <label>
          What happened? (optional)
          <Textarea name="note" defaultValue={run.followup?.note} maxLength={500} />
        </label>
        <p>Records a follow-up for Insights and Project memory. Your branch stays unchanged.</p>
        {error && <p role="alert">{error}</p>}
        <div className="end">
          <Button size="sm" type="submit" disabled={saving}>
            Save follow-up
          </Button>
        </div>
      </form>
    </details>
  )
}
