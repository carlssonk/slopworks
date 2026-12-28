import { z } from 'zod'
import type { Run } from '../src/model.ts'
import { acceptance } from './feature.ts'
import { visualDefect } from './visual.ts'

const note = z.string().trim().min(1).max(400)
export const briefSchema = z.strictObject({
  scope: note,
  constraints: note,
  risks: note,
  files: z.array(note).min(1).max(12),
  requirements: acceptance,
})
export const reviewSchema = z.strictObject({
  verdict: z.enum(['pass', 'changes', 'incomplete']),
  findings: z.array(z.strictObject({ file: note, note })).max(4),
  unexamined: note,
})
export type Brief = z.infer<typeof briefSchema>
export type Verdict = z.infer<typeof reviewSchema>

export function interruptStudio(run: Run) {
  if (!run.studio) return
  run.studio.ended = Date.now()
  for (const part of run.studio.split?.plan?.parts ?? []) {
    if (part.state !== 'building' && part.state !== 'waiting') continue
    part.state = 'failed'
    part.error = 'Interrupted'
  }
  for (const a of run.studio.assignments)
    if (a.state === 'running') {
      a.ended = run.studio.ended
      a.state = 'failed'
      a.failure ??= 'Interrupted'
    }
}

// Reserve synchronously, then checkpoint before Mika is dispatched. A failed
// edit or a restart must not turn a single allowance into a new one.
export function reserveCorrection(run: Run, failure: string | undefined, allowVisual: boolean) {
  const studio = run.studio
  const review = studio?.review
  if (
    !studio ||
    !review ||
    review.verdict === 'incomplete' ||
    !run.candidate ||
    studio.reviewedSha !== run.candidate ||
    studio.correction ||
    run.refresh ||
    run.rerecord
  )
    return false
  const defect = run.autoVisualRepair && allowVisual ? visualDefect(run) : undefined
  const issues = [
    failure,
    ...(review.verdict === 'changes' ? review.findings.map((f) => f.file + ' · ' + f.note) : []),
    defect && 'Layout defect · ' + defect.view + ' ' + defect.zone + ' · ' + defect.kind,
  ].filter(Boolean)
  if (!issues.length) return false
  run.repairReason = issues.join('\n')
  studio.correction = { sha: run.candidate, reason: run.repairReason }
  return true
}
