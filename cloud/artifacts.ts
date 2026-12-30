import type { Context } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './app.ts'
import type { Project, Run } from '../src/model.ts'
import { combinedDiff, pinned } from '../server/links.ts'
import { rejected, workspaceKey } from './jobs.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { featureSchema } from '../server/feature.ts'
import { proposal, verification } from '../server/evidence-schema.ts'
import { reportSchema, sceneSource } from '../server/repository.ts'
import { bundle, captureFiles, sceneFiles, evidence, evidenceKey, type Job } from './protocol.ts'
import type { Source } from './github.ts'

export function bundleKey(run: Run) {
  return run.saved ? run.saved.source + '/checkpoint-' + run.saved.sha : run.id + '/' + bundle
}

export const result = z.strictObject({
  verification: verification.optional(),
  stats: z.unknown().optional(),
  sheet: z.unknown().optional(),
  builderReport: reportSchema.optional(),
  agentCapture: z
    .strictObject({
      id: z.enum(['capture', 'agent']),
      label: z.enum(['Agent capture', 'Agent scene']),
      width: z.number().int().min(1).max(4096),
      height: z.number().int().min(1).max(4096),
      video: z.literal(false),
    })
    .optional(),
  challenge: z
    .strictObject({
      verdict: z.enum(['clear', 'concern', 'unavailable']),
      finding: z.string().min(1).max(320),
      check: z.string().min(1).max(320),
    })
    .optional(),
  effort: z.enum(['standard', 'high']).optional(),
  replanned: z.boolean().optional(),
  investigated: z.boolean().optional(),
  sceneModule: sceneSource.optional(),
  proposal: proposal.optional(),
  invalidProposal: z.literal(true).optional(),
  feature: featureSchema.optional(),
  repaired: z.boolean().optional(),
  candidate: z.string().regex(/^[a-f0-9]{40}$/),
  diff: z.string().min(1).max(400000),
  checks: z.array(z.string().max(2500)).min(1).max(500),
})
const notes = result.pick({
  candidate: true,
  builderReport: true,
  effort: true,
  repaired: true,
  investigated: true,
  proposal: true,
  invalidProposal: true,
  sceneModule: true,
})

export async function artifactStep(
  c: Context<AppEnv>,
  step: string,
  job: Job,
  run: Run,
  project: Project,
  parent: Run | undefined,
  source: Source,
  save: () => Promise<void>,
) {
  const method = c.req.method
  if (method === 'GET') {
    if (
      step === 'retry.bundle' &&
      job.role === 'build' &&
      run.resume === 'verification' &&
      run.saved &&
      run.status === 'building'
    ) {
      const snapshot = await c.env.MEDIA.get(bundleKey(run))
      if (!snapshot) throw rejected()
      return c.body(snapshot.body as unknown as ReadableStream)
    }
    const sourceRun = job.role === 'publish' ? run : parent
    const mark = run.moment ?? run.region
    const selected = run.visualRepair
      ? run.visualRepair.view + '-after.png'
      : mark && mark.device + '-after.' + (run.moment ? 'webm' : 'png')
    const matchedView =
      run.rerecord &&
      parent?.agentCapture &&
      evidence(parent).includes(step) &&
      step.startsWith('scene-')
    if (
      !sourceRun ||
      (step !== bundle && !(job.role === 'build' && (step === selected || matchedView)))
    )
      throw rejected()
    const file = await c.env.MEDIA.get(
      step === bundle ? bundleKey(sourceRun) : evidenceKey(sourceRun, step),
    )
    if (!file) return c.notFound()
    return c.body(file.body as unknown as ReadableStream)
  }
  if (
    step === 'manifest' &&
    method === 'POST' &&
    job.role === 'build' &&
    run.status === 'verifying' &&
    run.repositories &&
    !run.previewRepo
  ) {
    const manifest = z
      .strictObject({
        preview: z.string(),
        changes: z
          .array(
            z.strictObject({
              id: z.string(),
              candidate: z.string().regex(/^[a-f0-9]{40}$/),
              diff: z.string().min(1).max(400000),
              checks: z.array(z.string().max(2500)).min(1).max(80),
            }),
          )
          .min(1)
          .max(run.repositories.length),
      })
      .parse(await c.req.json())
    const rows = pinned(project, run)
    for (const change of manifest.changes) {
      const rev = rows.find((x) => x.rev.id === change.id)?.rev
      if (!rev || rev.candidate || rev.readOnly || change.candidate === rev.base) throw rejected()
      Object.assign(rev, change)
    }
    const main = rows.find((x) => x.rev.id === manifest.preview && x.rev.candidate)
    if (!main || combinedDiff(run.repositories).length > 400000) throw rejected()
    run.previewRepo = manifest.preview
    const runner = main.repo.runner
    run.recording = runner
      ? { kind: runner.kind, seed: runner.kind === 'game' ? runner.seed : undefined }
      : undefined
    await save()
    return c.json({ ok: true })
  }
  if (
    step === 'applied' &&
    method === 'POST' &&
    job.role === 'publish' &&
    run.repositories &&
    run.status === 'publishing'
  ) {
    const { id } = z.strictObject({ id: z.string() }).parse(await c.req.json())
    const row = pinned(project, run).find((x) => x.rev.id === id)
    if (!row?.rev.candidate || (await source.head(row.repo)) !== row.rev.candidate) throw rejected()
    row.rev.published = true
    await save()
    return c.json({ ok: true })
  }
  const required = [bundle, ...evidence(run)]
  if (
    run.native &&
    (!run.parent || (run.rerecord && parent?.agentCapture?.id === 'capture')) &&
    !run.repositories &&
    run.status === 'verifying'
  )
    required.push(...captureFiles)
  if (run.native && !run.repositories && run.status === 'verifying') required.push(...sceneFiles)
  const checkpoint = /^checkpoint-([0-9a-f]{40})$/.exec(step)?.[1]
  if (method === 'POST' && step === 'candidate-notes') {
    if (
      job.role !== 'build' ||
      run.status !== 'verifying' ||
      run.refresh ||
      run.rerecord ||
      run.repositories ||
      run.resume === 'verification' ||
      (run.target && job.handoff !== 'ready')
    )
      throw rejected()
    const fields = notes.parse(await c.req.json())
    if (
      (fields.proposal && !project.agentChecks) ||
      (fields.sceneModule && (!run.native || !run.requirements?.[0]?.manual)) ||
      (fields.builderReport && !run.native && !run.repository)
    )
      throw rejected()
    // Keep notes pending until the matching immutable Git bundle is durable.
    job.notes = fields
    await save()
    return c.json({ ok: true })
  }
  if (method === 'PUT' && job.role === 'build' && (required.includes(step) || checkpoint)) {
    if (
      checkpoint &&
      (run.status !== 'verifying' ||
        run.refresh ||
        run.rerecord ||
        run.resume === 'verification' ||
        checkpoint === run.base ||
        (job.notes && job.notes.candidate !== checkpoint) ||
        (run.target && job.handoff !== 'ready'))
    )
      throw rejected()
    const size = Number(c.req.header('content-length'))
    if (!Number.isSafeInteger(size) || size <= 0 || size > 64 * 1024 * 1024 || !c.req.raw.body)
      throw new Error('Artifact must be 1 byte to 64 MiB.')
    const saved = await c.env.MEDIA.put(
      checkpoint ? run.id + '/' + step : evidenceKey(run, step),
      c.req.raw.body as unknown as Parameters<R2Bucket['put']>[1],
      { onlyIf: { etagDoesNotMatch: '*' } },
    )
    if (!saved && !checkpoint) throw new Error('Evidence already uploaded.')
    if (checkpoint) {
      // Immutable per candidate. A concurrent D1 writer may have won after
      // the R2 upload. A repeat can attach the same object without replacing it.
      if (job.notes) {
        const { candidate: _, ...fields } = job.notes
        run.sceneModule = fields.sceneModule
        Object.assign(run, fields)
        delete job.notes
      }
      if ((run.repository || run.native) && run.target) {
        const output = job.response && (await c.env.MEDIA.get(job.response))
        if (!output || !workspaceKey(job, run)) throw rejected()
        run.builderReport = reportSchema.parse((await output.json<{ report: unknown }>()).report)
      }
      run.saved = { source: run.id, sha: checkpoint }
      run.repaired = job.repaired ?? run.repaired
      await save()
    }
    return c.json({ ok: true })
  }
}
