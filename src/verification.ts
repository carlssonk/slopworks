import type { Run } from './model'
import type { z } from 'zod'
import type { verification, proposal, result } from '../server/evidence-schema.ts'

export type Verification = z.infer<typeof verification>
export type Proposal = z.infer<typeof proposal>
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

// The build finished, but Slopworks could not complete its own checks.
export const checksLabel = 'Slopworks checks'
export function checksFailed(report?: Verification) {
  return !!report?.observations.some(
    (row) =>
      row.source === 'Slopworks' &&
      row.label.endsWith(checksLabel) &&
      (row.after?.status === 'failed' || row.after?.status === 'unavailable'),
  )
}

export function hasMedia(run: Run) {
  return run.verification?.media !== 'none'
}
export function hasVideo(run: Run) {
  return !!run.recording && (!run.verification || run.verification.media === 'recording')
}
