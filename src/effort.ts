import type { Run } from './model'
import { layered } from './layers.ts'

export type EffortMode = 'auto' | 'standard' | 'high'

// Only owner-visible text and an accepted recommendation influence the initial
// budget. Logs, repository contents and planner-generated labels cannot raise it.
export function effortRisk(text: string, recommended = false) {
  if (/\b(payments?|billing|refunds?|payouts?|checkout|transactions?)\b/i.test(text))
    return 'A mistake could affect a financial transaction.'
  if (
    /\b(authentication|authorization|permissions?|credentials?|security|privacy|access control)\b/i.test(
      text,
    )
  )
    return 'Access or private data could be affected.'
  if (
    /\b(migrat(?:e|ing|ion)s?|data loss|corruption|irreversible|overwrite|permanently delet\w*|delete (?:all|every)\b|wipe)\b/i.test(
      text,
    )
  )
    return 'Lost or changed data may be hard to restore.'
  if (
    /\b(multiplayer|race conditions?|concurren(?:t|cy)|intermittent(?:ly)?|sporadic(?:ally)?|deadlocks?|desync\w*|flaky)\b/i.test(
      text,
    )
  )
    return 'Timing or shared state can hide a failure in a single replay.'
  if (recommended) return 'The agent recommended high effort for this task.'
}

// Visibility says nothing about the contents of a rendered element. In
// particular, four different labels can all target the same visible canvas.
export function visibilityOnly(feature: Run['feature']) {
  const indices = new Set<number>()
  feature?.requirements.forEach((requirement, i) => {
    if (requirement.interactive) return
    const assertions = feature.steps.filter((step) => 'test' in step && step.test === i + 1)
    if (assertions.length && assertions.every((step) => 'visible' in step)) indices.add(i)
  })
  return indices
}

export function needsChallenge(run: Run) {
  if (run.refresh || run.rerecord || !layered(run, 'challenge')) return false
  if (run.layers) return true
  if (run.effort === 'high') return true
  return (
    !!run.autoEffort &&
    !run.localReviewer &&
    !run.reviewer &&
    (!!run.screenshots || visibilityOnly(run.feature).size > 0)
  )
}

export function effortSummary(run: Run) {
  const auto = run.autoEffort
  if (!auto) return
  const lines = [
    auto.risk ? 'High effort from the start. ' + auto.risk : 'Started with standard build effort.',
  ]
  if (run.defect && !auto.risk) lines.push('High effort for planning the bug reproduction.')
  if (auto.replanned)
    lines.push('The demo plan needed correction. The verifier used high effort for the retry.')
  if (run.repaired && !auto.risk)
    lines.push('A failed check raised the repair and review to high effort.')
  if (run.effort === 'standard' && run.challenge)
    lines.push(
      run.screenshots
        ? 'A separate review compared the screenshots you shared.'
        : 'Visibility alone could not establish the outcome, so a separate review was requested.',
    )
  return lines.join(' ')
}
