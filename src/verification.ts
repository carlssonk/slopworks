import type { Run } from './model'
import type { z } from 'zod'
import type { verification, result } from '../server/evidence-schema.ts'

export type Verification = z.infer<typeof verification>
export type Result = z.infer<typeof result>
export type Observation = Verification['observations'][number]

export function finding(row: Observation) {
  const { before, after } = row
  if (after?.status === 'failed') {
    if (before?.status === 'passed') return 'New failure'
    if (before?.status === 'failed')
      return before.exit === after.exit && before.detail === after.detail
        ? 'Failed on both'
        : 'Failure changed'
    return 'Failed'
  }
  if (after?.status === 'unavailable' || after?.status === 'skipped') return 'Not checked'
  if (before?.status === 'failed' && after?.status === 'passed') return 'Now passing'
  if (before?.status === 'unavailable' || before?.status === 'skipped')
    return after ? 'After only' : 'Not checked'
  return undefined
}

export function concerns(report: Verification) {
  return report.observations.filter((row) => {
    const status = finding(row)
    return status && status !== 'Now passing'
  })
}

// Passing regression checks can be saved on approval. Incomplete checks stay visible.
export const checksLabel = 'Slopworks checks'
export function checksFailed(report?: Verification) {
  return (
    !report ||
    report.observations.some(
      (row) =>
        row.after?.status === 'failed' ||
        row.after?.status === 'unavailable' ||
        row.after?.status === 'skipped',
    )
  )
}

export function hasMedia(run: Run) {
  return run.verification?.media !== 'none'
}
export function hasVideo(run: Run) {
  return !!run.recording && (!run.verification || run.verification.media === 'recording')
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
