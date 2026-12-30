import { z } from 'zod'
import { connection, objectiveGoal, pathRule } from './contract.ts'
import {
  busy,
  atReviewLimit,
  canSubmit,
  secondReviewer,
  type Run,
  type State,
  type Project,
} from '../src/model.ts'
import { hasMedia } from '../src/verification.ts'
import { confirmed } from '../src/memory.ts'
import type { Capabilities } from './capabilities.ts'
import type { PlanningInput } from './planning.ts'

// These requests have no candidate, publication rights or task history.
// The same schemas apply to a local call and a remote inspection ticket.
export const inspectionMinutes = (timeout: number) => Math.min(10, timeout)
export const findFilesRequest = z.strictObject({
  path: z.string(),
  base: z.string(),
  entry: pathRule,
  goal: objectiveGoal,
  staticSite: z.boolean(),
  readOnly: z.array(pathRule).max(64),
})
export const contextRequest = z.strictObject({
  version: z.string(),
  goal: objectiveGoal,
  observe: z.boolean().optional(),
})
export const testRequest = connection
  .required()
  .extend({ keep: z.array(z.uuid()).max(8).optional() })
export const previewRequest = z.strictObject({ version: z.string(), agent: z.string() })
export const opinionRequest = z.strictObject({
  candidate: z.string().regex(/^[0-9a-f]{40}$/),
  agent: z.enum(['Codex', 'Claude Code']),
  screenshots: z.boolean(),
})
export const opinionVerdict = z.strictObject({
  verdict: z.enum(['clear', 'concern']),
  finding: z.string().trim().min(1).max(320),
  check: z.string().trim().min(1).max(320),
})
export type OpinionRequest = z.infer<typeof opinionRequest>
export type InspectionRequest =
  | { kind: 'test' }
  | { kind: 'discover'; input: z.infer<typeof findFilesRequest> }
  | { kind: 'context'; input: z.infer<typeof contextRequest> }
  | { kind: 'preview' }
  | { kind: 'refine'; input: PlanningInput; preferences: string[] }
  | { kind: 'opinion'; input: OpinionRequest; id: string }

export function preferencesFor(state: State, id: string) {
  return [...(state.preferences?.[id]?.rules.map((r) => r.text) ?? []), ...confirmed(state, id)]
}

// Rendering the original app uses the verifier and needs no model call.
export function canPlan(
  state: State,
  p: Project,
  access: Capabilities,
  reserved: boolean,
  kind: 'preview' | 'refine',
) {
  return (
    (kind === 'preview' || access.planning !== 'unavailable') &&
    !p.linked?.length &&
    !reserved &&
    canSubmit(state, p) &&
    !atReviewLimit(state, p.id)
  )
}

export function previewable(p: Project) {
  if (p.linked?.length || (p.runner && p.runner.kind !== 'browser'))
    throw Error('Preview needs a browser project or static site.')
}

export function checkOpinion(state: State, run: Run, input: OpinionRequest) {
  if (
    secondReviewer(run) !== input.agent ||
    !run.diff ||
    (input.screenshots && (!hasMedia(run) || (run.recording && run.recording.kind !== 'browser')))
  )
    throw Error('Choose a different reviewer for a verified change.')
  if (
    run.status !== 'review' ||
    run.secondOpinion ||
    run.candidate !== input.candidate ||
    state.runs.some((r) => r.parent === run.id && busy(r))
  )
    throw Error('This review has changed. Reopen Checks.')
}

// Only the evidence listed in the consent UI crosses providers. In particular,
// never forward the builder conversation, crash report or an earlier verdict.
export function opinionSubject(run: Run, screenshots: boolean): Run {
  const {
    id,
    project,
    branch,
    revision,
    base,
    provider,
    time,
    status,
    goal,
    criteria,
    feedback,
    feature,
    checks,
    recording,
    agentCapture,
    diff,
  } = run
  return {
    id,
    project,
    branch,
    revision,
    base,
    provider,
    time,
    status,
    goal,
    criteria,
    feedback,
    feature,
    checks,
    recording,
    agentCapture,
    screenshots,
    diff: diff?.slice(0, 60001),
  }
}
