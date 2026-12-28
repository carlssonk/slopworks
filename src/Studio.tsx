import { Lineup } from './Teammates'
import { memberName, defaults } from './team'
import type { Run, StudioAssignment } from './model'

const labels: Record<StudioAssignment['stage'], string> = {
  brief: 'is writing the brief',
  build: 'is building',
  baseline: 'Recording the baseline',
  verify: 'Checking the change',
  plan: 'Planning the demo',
  review: 'is reviewing',
  visual: 'is checking visuals',
  correct: 'is correcting the change',
  restore: 'Restoring the candidate',
}

export function stageLabel(run: Run, task: StudioAssignment) {
  return (task.role === 'Slopworks' ? '' : memberName(run, task.role) + ' ') + labels[task.stage]
}

function duration(ms: number) {
  return ms < 1000
    ? ms + ' ms'
    : ms < 60000
      ? (ms / 1000).toFixed(1) + 's'
      : Math.floor(ms / 60000) + 'm ' + Math.floor((ms % 60000) / 1000) + 's'
}
export function studioSummary(run: Run) {
  const studio = run.studio!
  if (studio.split)
    return (
      'Split · ' +
      (run.repaired ? 'Corrected by builder ' + studio.split.correctedBy : 'Reviewed together')
    )
  const reviewer = memberName(run, 'Scout')
  if (studio.review?.verdict === 'changes') return 'Studio · ' + reviewer + ' raised concerns'
  if (run.repaired) return 'Studio · Corrected once'
  return 'Studio · ' + reviewer + ' reviewed'
}
export function StudioDetails({ run, activity = false }: { run: Run; activity?: boolean }) {
  if (!run.studio) return null
  const { brief, review, started, ended, assignments, correction, split } = run.studio
  const { Atlas, Mika, Scout } = run.studio.team ?? defaults
  const elapsed = duration((ended ?? Date.now()) - run.time)
  return (
    <div className="grid gap-2 min-w-0 text-sm wrap-anywhere">
      {split?.plan && (
        <div className="grid gap-2">
          <strong>
            Split · {split.plan.order === 'parallel' ? 'Independent parts' : 'In sequence'} ·
            Builder {split.plan.integrator} integrates
          </strong>
          <p>{split.plan.interface}</p>
          {split.plan.parts.map((part, i) => (
            <div key={part.id} className="quote">
              <b>
                Builder {i + 1} ·{' '}
                {split.builders[i] === 'default'
                  ? (run.studio?.connections?.Mika ?? Mika.name)
                  : split.builders[i]}{' '}
                · {part.state}
              </b>
              {part.attempt > 1 && ' · Attempt ' + part.attempt}
              <p>{part.task}</p>
              <p>{part.files.join(', ')}</p>
              {part.error && <p>{part.error}</p>}
            </div>
          ))}
          {split.conflicts && <p>Conflicting files · {split.conflicts.join(', ')}</p>}
          {split.correctedBy && (
            <p>
              Correction assigned to builder {split.correctedBy} · {correction?.reason}
            </p>
          )}
        </div>
      )}
      {activity ? (
        <details>
          <summary>Studio team</summary>
          <Lineup run={run} />
        </details>
      ) : (
        <>
          <strong>
            {studioSummary(run)} · {elapsed}
          </strong>
          <Lineup run={run} />
          {review?.findings.map((item, i) => (
            <p key={i}>
              <b>{item.file}</b> · {item.note}
            </p>
          ))}
          {review && (
            <p>
              Outside {Scout.name}’s review · {review.unexamined}
            </p>
          )}
          {correction && !split && (
            <p className="quote">
              <b>{run.repaired ? Mika.name + ' corrected' : 'Correction requested'}</b> ·{' '}
              {correction.reason}
            </p>
          )}
          {brief && (
            <details>
              <summary>
                {Atlas.name}’s brief for {split ? 'both builders' : Mika.name}
              </summary>
              <p>{brief.scope}</p>
              <p>
                <b>Constraints</b> · {brief.constraints}
              </p>
              <p>
                <b>Risks</b> · {brief.risks}
              </p>
              <p>
                <b>Files</b> · {brief.files.join(', ')}
              </p>
              <ul className="list-disc pl-5">
                {brief.requirements.map((r, i) => (
                  <li key={i}>
                    {r.view ? r.view + ' only · ' : ''}
                    {r.label}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      <details>
        <summary>
          {activity ? 'Studio · ' : ''}
          {assignments.length} assignments · {elapsed} total
        </summary>
        <p>
          {run.provider} · {duration((started ?? ended ?? Date.now()) - run.time)} in queue ·
          Overlapping steps count once in total time.
        </p>
        <ol className="grid gap-2 mt-2">
          {assignments.map((a) => (
            <li key={a.id}>
              <b>
                {memberName(run, a.role)} · {a.stage}
              </b>{' '}
              · {a.state} · {duration((a.ended ?? Date.now()) - a.started)}
              <p>
                {a.failure ??
                  (a.result && /^[0-9a-f]{40}$/.test(a.result)
                    ? 'Candidate ' + a.result.slice(0, 8)
                    : a.result)}
              </p>
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}
