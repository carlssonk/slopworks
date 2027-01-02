import type { Run, Scene } from './model'
import type { z } from 'zod'
import type { verification, result } from '../server/evidence-schema.ts'

export type Verification = z.infer<typeof verification>
export type Result = z.infer<typeof result>
export type Observation = Verification['observations'][number]

const incomplete = (status?: Result['status']) => status === 'unavailable' || status === 'skipped'

export function finding({ before, after }: Observation) {
  const prior = before?.status
  const current = after?.status
  if (after?.status === 'failed') {
    if (prior === 'passed') return 'New failure'
    if (before?.status === 'failed')
      return before.exit === after.exit && before.detail === after.detail
        ? 'Failed on both'
        : 'Failure changed'
    return 'Failed'
  }
  if (incomplete(current)) return 'Not checked'
  if (prior === 'failed' && current === 'passed') return 'Now passing'
  if (incomplete(prior)) return after ? 'After only' : 'Not checked'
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
    report.observations.some(({ after }) => after?.status === 'failed' || incomplete(after?.status))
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
function visibilityOnly(feature: Run['feature']) {
  const indices = new Set<number>()
  feature?.requirements.forEach((requirement, i) => {
    if (requirement.interactive) return
    const assertions = feature.steps.filter((step) => 'test' in step && step.test === i + 1)
    if (assertions.length && assertions.every((step) => 'visible' in step)) indices.add(i)
  })
  return indices
}

// Use one interpretation for the evidence badge, the checks panel and approval.
export function reviewEvidence(run: Run, scene?: Scene) {
  const { verification: report, recording } = run
  const manual = visibilityOnly(run.feature)
  const issues = report ? concerns(report) : []
  const passed = report?.observations.filter((row) => row.after?.status === 'passed').length ?? 0
  const failed = issues.filter((row) => row.after?.status === 'failed').length
  const regressions = issues.filter((row) => finding(row) === 'New failure').length
  const warning = regressions
    ? `${regressions} new failure${regressions === 1 ? '' : 's'}`
    : failed
      ? failed + ' failed'
      : issues.length
        ? issues.length + ' to review'
        : ''
  function scope() {
    if (report?.manual) return 'Manual review'
    if (manual.size) return 'Check by eye'
    if (!hasMedia(run)) return report?.observations.length ? 'Code' : 'Diff only'
    if (run.repository) return 'Repository'
    switch (recording?.kind) {
      case 'game':
        return 'Seed ' + recording.seed
      case 'browser':
        return 'Browser app'
      case 'cli':
        return 'CLI'
      case undefined:
        return /^\+\+\+ b\/.+\.html$/m.test(run.diff ?? '') ? 'Markup changed' : 'CSS only'
    }
  }
  function coverage(): [string, boolean] {
    if (!hasMedia(run)) return ['No visual comparison', true]
    if (report?.manual) return ['Manual review needed', true]
    if (manual.size) return ['Check by eye', true]
    if (scene) return ['Matched scene · ' + scene.label, false]
    if (run.feature) return ['Feature demo in After', false]
    if (hasVideo(run)) return ['Inspect recording', false]
    return ['Interactions untested', true]
  }
  const [message, limited] = coverage()
  const changes = run.repositories?.filter((r) => r.candidate)
  const preview = changes?.find((r) => r.id === run.previewRepo) ?? run
  const source = preview.source ?? run.source
  return {
    preview,
    sourceLabel:
      run.provider === 'Sample'
        ? 'Sample project'
        : source === run.candidate
          ? source?.slice(0, 8)
          : (source ?? run.provider),
    partial: changes?.some((r) => r.published),
    manual,
    issues,
    passed,
    failed,
    warning,
    scope: scope(),
    coverage: message,
    limited,
    changes,
  }
}
