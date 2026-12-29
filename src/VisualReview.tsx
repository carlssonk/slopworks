import { Eye, TriangleAlert, CircleHelp, Check, Clock3 } from 'lucide-react'
import type { Run } from './model'
import type { VisualReview } from '../server/visual'

const priority = { concern: 0, uncertain: 1, pass: 2 }
const categories = {
  objective: 'Requested outcome',
  regressions: 'Regressions',
  design: 'Design',
  evidence: 'Evidence',
}
const reasons = {
  timeout: 'The reviewer did not respond within three minutes.',
  provider: 'The selected reviewer was unavailable or stopped.',
  invalid: 'The response was incomplete or did not match the evidence image.',
  capture: 'Slopworks could not prepare the review image.',
}
const labels = { pass: 'Passed', concern: 'Concern', uncertain: 'Unclear' }

export function VisualBadge({ review }: { review: VisualReview }) {
  if (review.status === 'pending')
    return (
      <span className="row">
        <Clock3 />
        Reviewing visuals
      </span>
    )
  if (review.status === 'unavailable')
    return (
      <span className="row">
        <CircleHelp />
        Visuals unrated
      </span>
    )
  const results = Object.values(review.assessment)
  const count = results.filter((item) => item.status === 'concern').length
  if (count)
    return (
      <span className="row visual-warning">
        <TriangleAlert />
        {count} visual {count === 1 ? 'concern' : 'concerns'}
      </span>
    )
  if (results.some((item) => item.status === 'uncertain'))
    return (
      <span className="row visual-warning">
        <CircleHelp />
        Visuals unclear
      </span>
    )
  return (
    <span className="row green">
      <Eye />
      Visual review · Clear
    </span>
  )
}

export function VisualDetails({ run }: { run: Run }) {
  const review = run.visual
  if (!review) return null
  const name =
    run.reviewer?.agent ?? (run.localReviewer === 'adapter' ? 'Local adapter' : run.localReviewer)
  return (
    <div className="visual-details">
      <strong>Visual review · {name}</strong>
      {run.visualRepair && (
        <p>
          Automatic repair for {run.visualRepair.kind} in the {run.visualRepair.zone} third of the{' '}
          {run.visualRepair.view} screenshot. Compare with v{run.revision - 1} in history. No
          further automatic edits.
        </p>
      )}
      {run.visualRepairSkipped && <p>{run.visualRepairSkipped}</p>}
      {review.status === 'pending' ? (
        <p>
          {run.autoVisualRepair
            ? 'Review in progress. A clear defect can trigger one repair. Deciding now skips it.'
            : 'Review in progress. You can decide now.'}
        </p>
      ) : review.status === 'unavailable' ? (
        <p>{reasons[review.reason]} Functional checks still apply.</p>
      ) : (
        <>
          <p>
            {!run.autoVisualRepair && 'Advisory · '}Matched screenshots
            {run.recording
              ? ' and four sampled frames per After recording. Brief interactions may be missed.'
              : '.'}
          </p>
          {(Object.keys(categories) as (keyof typeof categories)[])
            .sort(
              (a, b) =>
                priority[review.assessment[a].status] - priority[review.assessment[b].status],
            )
            .map((key) => {
              const item = review.assessment[key]
              const Icon =
                item.status === 'pass'
                  ? Check
                  : item.status === 'concern'
                    ? TriangleAlert
                    : CircleHelp
              return (
                <div key={key}>
                  <div className={'row ' + (item.status === 'pass' ? 'green' : 'visual-warning')}>
                    <Icon />
                    {categories[key]} · {labels[item.status]}
                  </div>
                  <p>{item.note}</p>
                </div>
              )
            })}
        </>
      )}
    </div>
  )
}
