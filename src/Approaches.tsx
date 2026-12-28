import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, WandSparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { Approach } from '../server/approaches'
import { directionKey, type Project, type State } from './model'
import { request } from './request'
import { defaults } from './team'
import { Face } from './Teammates'

export function Approaches({
  state,
  project,
  goal,
  criteria,
  builders,
  planning,
  setPlanning,
}: {
  state: State
  project: Project
  goal: string
  criteria: string
  builders: { key: string; label: string }[]
  planning: boolean
  setPlanning: (value: boolean) => void
}) {
  const lead = state.team?.Atlas ?? defaults.Atlas
  const connection = state.approachConnection
  const version = project.version ?? project.id
  const [ideas, setIdeas] = useState<Approach[]>()
  const [drafts, setDrafts] = useState<(string | undefined)[]>([])
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const values = [0, 1].map((i) => drafts[i] ?? ideas?.[i].direction ?? '')
  const duplicate = !!values[0].trim() && directionKey(values[0]) === directionKey(values[1])
  const second = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    second.current?.setCustomValidity(duplicate ? 'Choose two different approaches.' : '')
  }, [duplicate])
  // Polling replaces state objects. Only invalidate suggestions when the inputs change.
  const context = JSON.stringify([
    project.id,
    version,
    goal,
    criteria,
    lead,
    connection,
    state.preferences?.[project.id]?.version,
  ])
  useEffect(() => {
    setIdeas(undefined)
    setError('')
    return () => {
      pending.current?.abort()
      pending.current = null
      setPlanning(false)
    }
  }, [context, setPlanning])

  function edit(index: number, text?: string) {
    setDrafts((previous) => {
      const next = [...previous]
      next[index] = text
      return next
    })
  }
  async function suggest() {
    if (!connection || pending.current || !goal.trim()) return
    const controller = new AbortController()
    pending.current = controller
    setPlanning(true)
    setError('')
    try {
      const result = await request(
        'projects/' + project.id + '/approaches',
        { goal, criteria, version, connection },
        controller.signal,
      )
      if (!controller.signal.aborted) setIdeas(result.ideas)
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setPlanning(false)
      }
    }
  }

  return (
    <>
      {connection && (
        <div className="approach-lead">
          <Face person={lead} status={planning ? 'Working' : 'Idle'} />
          <div>
            <strong>{lead.name}</strong> · {connection}
            <p>
              One call with the objective, project settings, saved preferences, guidance and
              editable files.
            </p>
          </div>
          {planning ? (
            <Button size="sm" variant="outline" onClick={() => pending.current?.abort()}>
              <LoaderCircle className="spin" /> Cancel suggestions
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={!goal.trim()} onClick={suggest}>
              <WandSparkles /> {ideas ? 'Suggest again' : 'Suggest approaches'}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="approach-error">
          {error}
        </p>
      )}
      {(['first', 'second'] as const).map((key, index) => {
        const idea = ideas?.[index]
        const edited = idea && values[index] !== idea.direction
        return (
          <div key={key} className="approach-row">
            <div
              className={
                builders.length ? 'grid gap-2 sm:grid-cols-[minmax(0,1fr)_17rem]' : undefined
              }
            >
              <label className="min-w-0">
                {index ? 'Second approach' : 'First approach'}
                <Textarea
                  ref={index ? second : undefined}
                  required
                  maxLength={400}
                  name={key}
                  value={values[index]}
                  rows={2}
                  aria-invalid={index === 1 && duplicate}
                  onChange={(event) => edit(index, event.target.value)}
                  placeholder={index ? 'Lead with bold type' : 'Lead with a full-width image'}
                />
              </label>
              {builders.length > 0 && (
                <label className="min-w-0 content-start">
                  {index ? 'Second builder' : 'First builder'}
                  <NativeSelect name={key + 'Builder'} defaultValue="default">
                    {builders.map((choice) => (
                      <option key={choice.key} value={choice.key}>
                        {choice.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </div>
            {idea && (
              <div className="approach-notes">
                {edited && (
                  <p>
                    <strong>{lead.name} suggested</strong> {idea.direction}{' '}
                    <button type="button" className="plain" onClick={() => edit(index)}>
                      Use suggestion
                    </button>
                  </p>
                )}
                <p>
                  <strong>Trade-off</strong> {idea.tradeoff}
                </p>
                <p>
                  <strong>Look for</strong> {idea.lookFor}
                </p>
              </div>
            )}
          </div>
        )
      })}
      {duplicate && (
        <p role="alert" className="approach-error">
          Choose two different approaches.
        </p>
      )}
      <p>
        Both builders start from the same commit.{' '}
        {state.occupiedSlots === undefined
          ? 'They run one at a time.'
          : (state.parallel ?? 1) === 1
            ? 'To run them together, set Parallel jobs to 2 in Agents.'
            : 'Two free slots let them work in parallel.'}
      </p>
    </>
  )
}
