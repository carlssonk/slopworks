import { z } from 'zod'
import { preserveBuildProfiles } from './projects.ts'
import type { State, Project, Run } from '../src/model.ts'
import { checksFailed } from '../src/verification.ts'
import { featureSchema, type Feature } from './feature.ts'

const expected = z.string().trim().min(1).max(200)
const example = z
  .strictObject({
    field: expected.optional(),
    value: z.string().max(200).optional(),
    click: expected,
    result: expected,
    within: expected.optional(),
    preserve: expected.optional(),
  })
  .refine((row) => !!row.field === (row.value !== undefined), 'Choose both a field and its input.')
export const ownerProof = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('browser'), cases: z.array(example).min(1).max(4) }),
  z.strictObject({ kind: z.literal('startup'), error: expected, result: expected }),
  z.strictObject({
    kind: z.literal('cli'),
    code: z.number().int().min(1).max(255),
    error: expected,
    result: expected,
  }),
  z.strictObject({
    kind: z.literal('game'),
    role: z.enum(['host', 'guest']),
    result: expected,
    preserve: expected,
  }),
])
export type OwnerProof = z.infer<typeof ownerProof>
export type Regression = { source: string; label: string } & (
  | { feature: Feature; proof?: undefined }
  | { proof: Exclude<OwnerProof, { kind: 'browser' }>; feature?: undefined }
)

export function ownerFeature(proof: Extract<OwnerProof, { kind: 'browser' }>): Feature {
  const steps: Feature['steps'] = []
  const requirements = proof.cases.map(({ field, value, click, result, within, preserve }, i) => {
    const test = i + 1
    if (field) steps.push({ fill: field, value: value! })
    steps.push({ click }, { test, text: result, ...(within ? { within } : {}) })
    if (preserve) steps.push({ test, visible: preserve, unchangedDuring: test })
    return { label: result, interactive: true }
  })
  return featureSchema.parse({ requirements, steps })
}

export function pinProof(p: Project, run: Run, raw: unknown) {
  if (!raw) return
  const proof = ownerProof.parse(raw)
  if (
    (proof.kind === 'startup' ? 'browser' : proof.kind) !== p.runner?.kind ||
    (p.runner?.kind === 'cli' && !p.runner.command.length)
  )
    throw Error('Choose a matching proof for a single candidate.')
  run.proof = proof
  if (proof.kind === 'browser') {
    run.feature = ownerFeature(proof)
    run.requirements = run.feature.requirements
  } else delete run.defect
}

export function regression(p: Project, run: Run): Regression {
  if (checksFailed(run.verification))
    throw Error('This check did not pass. Only a passing check can be saved.')
  if ((p.regressions?.length ?? 0) >= 8) throw Error('Keep at most eight saved checks.')
  if (run.feature && p.runner?.kind === 'browser')
    return {
      source: run.id,
      label: run.feature.requirements
        .map((r) => r.label)
        .join(' · ')
        .slice(0, 240),
      feature: structuredClone(run.feature),
    }
  if (run.proof && run.proof.kind !== 'browser')
    return {
      source: run.id,
      label: run.proof.result,
      proof: structuredClone(run.proof),
    }
  throw Error('Choose a verified example to save.')
}
export function keepRegressions(p: Project, previous?: Project, keep?: string[]) {
  p.regressions = previous?.regressions?.filter((r) => !keep || keep.includes(r.source))
  for (const saved of p.regressions ?? []) {
    const kind = saved.proof?.kind
    if (
      (kind === 'startup' || !kind ? 'browser' : kind) !== p.runner?.kind ||
      (p.runner?.kind === 'cli' && !p.runner.command.length)
    )
      throw Error('Remove saved ' + (kind ?? 'browser') + ' checks before changing runner types.')
  }
}
export function rememberCheck(state: State, p: Project, saved: Regression) {
  if (p.regressions?.some((r) => r.source === saved.source)) return
  preserveBuildProfiles(state, p)
  ;(p.regressions ??= []).push(saved)
  p.version = crypto.randomUUID()
}
