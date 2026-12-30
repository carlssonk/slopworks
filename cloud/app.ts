import { hostedCapabilities, personalAccess } from './capabilities.ts'
import {
  beginInspection,
  checkPlanning,
  freshInspection,
  finishInspection,
  subject,
  previewFor,
  previewKey,
  originalKey,
  reviewerTarget,
  type Planning,
} from './planning.ts'
import { opinionSubject, opinionVerdict, type InspectionRequest } from '../server/inspection.ts'
import {
  directTask,
  retryInput,
  assertScope,
  revisionInput,
  checkFeedback,
  checkReview,
  interrupted,
  recordReviewTime,
  approved,
  rejectReview,
  delivered,
} from '../server/tasks.ts'
import { proposal, verification } from '../server/evidence-schema.ts'
import { checksFailed, hasMedia } from '../src/verification.ts'
import { advisory, layered } from '../src/layers.ts'
import { permitted } from '../src/model.ts'
import { remoteHead, remotePins, remoteStatus } from './links.ts'
import { membership, modify, retainLinks, pinned, combinedDiff } from '../server/links.ts'
import {
  advanceSessions,
  authorizedProject,
  charge,
  checkSession,
  changePlan,
  discovered,
  discoverQuery,
  discoveryRequest,
  reserved,
} from './autonomy.ts'
import { changeIdeas, linkIdea, promotion, recheckIdea } from '../server/backlog.ts'
import { addReport } from './usage.ts'
import { atReviewLimit } from '../src/model.ts'
import { resolveDependencies } from '../server/review-queue.ts'
import { followup, updateMemory } from '../server/memory.ts'
import { keepRegressions, regression } from '../server/proof.ts'
import { updatePreferences } from '../server/preferences.ts'
import { prepareVisual, finishVisual } from './visual.ts'
import { assessVisual, repairDefect } from '../server/visual.ts'
import {
  workspacePartBytes,
  workspaceMaxParts,
  capturePair,
  sceneSource,
  checkedChanges,
  reportSchema,
} from '../server/repository.ts'
import { savedRoutine, sealTrigger, type Probe } from './routine.ts'
import {
  acceptance,
  featureSchema,
  parseAcceptance,
  setAcceptance,
  PlanError,
  proofFile,
} from '../server/feature.ts'
import { Hono } from 'hono'
import { z } from 'zod'
import type {
  D1Database,
  R2Bucket,
  Fetcher,
  DurableObjectNamespace,
  ReadableStream as WorkerStream,
} from '@cloudflare/workers-types'
import { busy, queued, type Run, type Project } from '../src/model.ts'
import { connection, inspection, settings } from '../server/contract.ts'
import { configure, preview } from '../server/profile.ts'
import {
  attach,
  connected,
  disconnect,
  projectLists,
  preserveBuildProfiles,
} from '../server/projects.ts'
import { dismiss } from '../server/retry.ts'
import { decision } from '../server/decision.ts'
import { discoverySourceSchema } from '../server/standing.ts'
import { due, read, type Records } from './database.ts'
import {
  captureFiles,
  sceneFiles,
  bundle,
  evidence,
  evidenceKey,
  type Job,
  type Role,
} from './protocol.ts'
import {
  taskHeader,
  taskScope,
  taskCallback,
  checkedEdits,
  digest,
  machineFor,
  presence,
  randomToken,
  target,
} from './personal.ts'
import { enqueue, reserve, advanceReviews, jobRuns, parentRun } from './schedule.ts'
import type { Source } from './github.ts'

export type Bindings = {
  SLOPWORKS_CONNECTION_KEY?: string
  SANDBOX?: DurableObjectNamespace
  DB: D1Database
  MEDIA: R2Bucket
  ASSETS: Fetcher
}
type User = 'owner' | 'sandbox' | 'personal' | 'claude' | Role
type Services = { source: Source; authenticate(req: Request): Promise<User | undefined> }
const taskId = (job: Job) => job.task ?? job.id
function scope(job: Job, editable: string[]) {
  return taskScope(job.stage, job.suppliedFiles ?? editable)
}
function workspaceKey(job: Job, run: Run, stage = job.stage) {
  if (
    job.role === 'build' &&
    (run.repository || run.native) &&
    run.target &&
    (stage === 'build' || stage === 'repair' || (run.discovering && stage === 'discover'))
  )
    return 'handoffs/' + job.id + '/workspace-' + stage + '.tar.gz'
}
// Only clean up after the D1 write commits. Another callback can still win
// a version conflict and need this archive.
async function clearHandoffs(media: R2Bucket, jobs: Job[]) {
  const keys = jobs.flatMap((job) => [
    'handoffs/' + taskId(job) + '/input',
    ...(job.response ? [job.response] : []),
  ])
  if (keys.length)
    await media.delete(keys).catch(() => console.warn('Could not clear private handoffs.'))
}
async function clearWorkspace(media: R2Bucket, job: Job, run: Run) {
  if (run.discovering || !busy(run)) await clearHandoffs(media, [job])
  if (job.role !== 'build' || (!run.repository && !run.native)) return
  if (job.upload) {
    await media
      .resumeMultipartUpload(job.upload.key, job.upload.id)
      .abort()
      .catch(() => console.warn('Could not abort repository upload.'))
  }
  const keys = [
    workspaceKey(job, run, 'build'),
    workspaceKey(job, run, 'repair'),
    workspaceKey(job, run, 'discover'),
  ].filter((key): key is string => !!key)
  if (keys.length)
    await media
      .delete(keys)
      .catch(() => console.warn('Could not remove temporary repository archive.'))
}
async function destroyRuntime(env: Bindings, job: Job) {
  if (!job.runtime || !env.SANDBOX) return
  await env.SANDBOX.getByName(job.runtime)
    .fetch('https://internal/runtime/stop', { method: 'POST' })
    .catch(() => console.warn('Runtime cleanup deferred to alarm.'))
}
const result = z.strictObject({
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
  sceneModule: true,
})
const rejected = () => new Error('This action is no longer available.')
function find<T extends { id: string }>(items: T[], id: string) {
  const item = items.find((r) => r.id === id)
  if (!item) throw rejected()
  return item
}
function updateSession(
  run: Run,
  job: Job,
  status: 'generating' | 'complete' | 'failed' | 'stopped',
) {
  const session = run.sessions?.find((s) => s.task === taskId(job))
  if (session && (session.status === 'waiting' || session.status === 'generating'))
    session.status = status
}
function skipChallenge(run: Run, job: Job) {
  updateSession(run, job, 'failed')
  job.handoff = 'ready'
  delete job.routineDigest
}
function probing(test?: Probe) {
  return !!test && ['waiting', 'generating'].includes(test.status) && test.deadline > Date.now()
}
function publicTest(test?: Probe) {
  if (!test) return
  const { id, deadline, session, status, error, native, inspect } = test
  return { id, deadline, session, status, error, native, inspect }
}
function remove(state: Records, job: Job) {
  state.jobs.splice(state.jobs.indexOf(job), 1)
}
function bundleKey(run: Run) {
  return run.saved ? run.saved.source + '/checkpoint-' + run.saved.sha : run.id + '/' + bundle
}
function finishError(state: Records, job: Job, message: string) {
  const run = find(jobRuns(state), job.run)
  updateSession(run, job, 'failed')
  delete run.dismissed
  const planning = state.planning?.find((item) => item.run.id === run.id)
  if (planning) {
    delete planning.request
    planning.expires = Date.now() + 5 * 60000
  }
  if (job.role === 'publish') {
    // A publish acknowledgement may be lost after Git accepted the push.
    // Keep the review open. Retrying compares the remote SHA.
    run.publicationFailures ??= []
    run.publicationFailures.push({ time: Date.now(), error: message })
    run.status = 'review'
    run.error = message
  } else interrupted(state, run, 'failed', message)
  remove(state, job)
}

export function application({ source, authenticate }: Services) {
  const hasRoutine = (state: Records) => !!(source.routine || state.claudeTrigger)
  function checkedSource(state: Records) {
    if (
      (state.target?.machine === 'routine' || state.reviewer?.machine === 'routine') &&
      probing(state.claudeProbe) &&
      state.claudeProbe?.pending
    )
      throw new Error('Wait for the Claude connection test or cancel it first.')
    return source
  }
  const app = new Hono<{ Bindings: Bindings; Variables: { user: User } }>()
  app.onError((e, c) =>
    c.json(
      {
        error:
          e instanceof z.ZodError
            ? 'Invalid request. Check your project settings.'
            : e.message.slice(0, 600),
      },
      e.message === 'Review changed. Refresh and retry.' ? 409 : 400,
    ),
  )
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    const user = await authenticate(c.req.raw)
    if (!user && c.req.method === 'POST' && taskCallback.test(c.req.path)) {
      const present =
        c.req.header(taskHeader) !== undefined || c.req.header('authorization') !== undefined
      return c.json(
        {
          error: present
            ? 'Malformed task credential. For Claude send the raw 64 lowercase hex characters in X-Slopworks-Task.'
            : 'Missing task credential. For Claude send X-Slopworks-Task on every callback.',
        },
        403,
      )
    }
    if (!user || (user === 'owner') === c.req.path.startsWith('/jobs/'))
      return c.json({ error: 'Access denied.' }, 403)
    if (
      user === 'owner' &&
      !['GET', 'HEAD'].includes(c.req.method) &&
      (c.req.header('origin') !== new URL(c.req.url).origin ||
        c.req.header('content-type') !== 'application/json')
    )
      return c.json({ error: 'Same-origin JSON required.' }, 403)
    c.set('user', user)
    await next()
  })
  async function load(env: Bindings) {
    const db = env.DB
    const current = await read(db)
    const expiredVisuals = current.state.visualTasks.filter((t) => t.deadline <= Date.now())
    if (expiredVisuals.length) {
      for (const task of expiredVisuals)
        finishVisual(current.state, task, { status: 'unavailable', reason: 'timeout' })
      await current.save()
      await env.MEDIA.delete(expiredVisuals.map((t) => 'handoffs/' + t.id + '/input')).catch(
        () => {},
      )
      return load(env)
    }
    const probe = current.state.claudeProbe
    if (probe?.digest && probe.deadline <= Date.now()) {
      probe.status = 'failed'
      probe.error =
        'Claude did not finish the test in five minutes. Check the task prompt, network and Access credentials.'
      delete probe.digest
      delete probe.pending
      await current.save()
      return load(env)
    }
    const expired = current.state.jobs.filter((j) => j.deadline <= Date.now())
    if (expired.length) {
      const retries = []
      // Scheduling may retire the session's private discovery run.
      const runs = jobRuns(current.state)
      for (const job of expired) {
        const run = find(runs, job.run)
        // A sandbox can disappear while the personal runner is generating.
        // Reuse only edits accepted before expiry. Rotate the job ID and
        // credential so late callbacks from the old sandbox cannot win.
        if (
          !run.autonomy &&
          source.backend === 'Sandbox' &&
          job.role === 'build' &&
          job.deadline > Date.now() - 15 * 60000 &&
          run.status === 'building' &&
          run.target &&
          job.handoff === 'ready' &&
          (!job.stage || job.stage === 'build') &&
          job.response &&
          !job.verificationRetry
        ) {
          const secret = randomToken()
          const retry: Job = {
            id: crypto.randomUUID(),
            run: run.id,
            role: 'build',
            claimed: false,
            digest: await digest(secret),
            handoff: 'ready',
            response: job.response,
            verificationRetry: true,
            suppliedFiles: job.suppliedFiles,
            investigation: job.investigation,
            machine: job.machine,
            stage: job.stage,
            requirements: job.requirements,
            deadline: Date.now() + 5 * 60000,
          }
          remove(current.state, job)
          current.state.jobs.push(retry)
          retries.push({ job: retry, secret, repo: connected(current.state, run.project).path })
        } else {
          finishError(current.state, job, 'Job expired. Check the runner logs before retrying.')
        }
      }
      await schedule(env, current.state, current.save)
      await Promise.all(expired.map((job) => clearWorkspace(env.MEDIA, job, find(runs, job.run))))
      await Promise.all(
        retries.map(({ job, repo, secret }) => dispatch(env, job, repo, true, secret)),
      )
      return read(db)
    }
    const plans = current.state.planning
    if (plans?.some((item) => item.expires <= Date.now())) {
      current.state.planning = plans.filter((item) => item.expires > Date.now())
      const expiredKeys = plans.flatMap((i) =>
        i.kind === 'preview' && i.screenshot && !current.state.planning!.includes(i)
          ? [previewKey(i.screenshot)]
          : [],
      )
      await current.save()
      if (expiredKeys.length) await env.MEDIA.delete(expiredKeys)
      return read(db)
    }
    return current
  }
  app.get('/api/state', async (c) => {
    if (c.req.header('if-none-match')) {
      const current = await c.env.DB.prepare(
        "SELECT max(version) AS version, (SELECT MIN(d) FROM (SELECT json_extract(value,'$.deadline') AS d FROM records WHERE key='job' UNION ALL SELECT json_extract(value,'$.deadline') FROM records WHERE key='claudeProbe' AND json_extract(value,'$.digest') IS NOT NULL UNION ALL SELECT json_extract(j.value,'$.deadline') FROM records,json_each(records.value) j WHERE records.key IN ('moreJobs','visualTasks'))) AS deadline FROM versions",
      ).first<{ version: number; deadline: number | null }>()
      if (
        current &&
        (!current.deadline || current.deadline > Date.now()) &&
        c.req.header('if-none-match') === '"' + current.version + '"'
      )
        return c.body(null, 304)
    }
    const { state, version } = await load(c.env)
    c.header('ETag', '"' + version + '"')
    return c.json({
      ...projectLists(state),
      preferences: state.preferences,
      memory: state.memory,
      capabilities: hostedCapabilities(state, source),
      refinementAvailable: hostedCapabilities(state, source).planning !== 'unavailable',
      pendingOpinions:
        state.planning?.flatMap((i) =>
          i.opinion && i.run.status !== 'failed' ? [i.opinion.id] : [],
        ) ?? [],
      opinionAgents: (['Codex', 'Claude Code'] as const).filter((agent) =>
        reviewerTarget(state, agent),
      ),
      autonomyAvailable: true,
      autonomyConnection: state.target?.agent ?? 'Cloud agent',
      autonomy: {
        plans: state.autonomy?.plans.map(({ credential: _, ...plan }) => plan) ?? [],
        sessions: state.autonomy?.sessions.map(({ discovery: _, ...session }) => session) ?? [],
      },
      occupiedSlots: state.jobs.length,
      reviewer: state.reviewer,
      autoVisualRepair: state.autoVisualRepair,
      scenes: Object.fromEntries(
        state.runs.flatMap((r) =>
          r.agentCapture && r.checks?.length && hasMedia(r) ? [[r.id, [r.agentCapture]]] : [],
        ),
      ),
      runs: state.runs.map((run) => {
        const job = state.jobs.find((j) => j.run === run.id && j.role === 'build')
        if (!job || job.stage === 'discover') return run
        if (job.handoff === 'ready')
          return run.status === 'building' && (!job.stage || job.stage === 'build')
            ? { ...run, awaitingVerification: true }
            : run
        return job.stage && job.stage !== 'build' ? { ...run, phase: job.stage } : run
      }),
      timeout: state.timeout,
      cloud: true,
      githubApp: source.githubApp,
      agent: state.target?.agent ?? 'Cloud agent',
      target: state.target,
      parallel: state.parallel,
      routine: hasRoutine(state),
      claude: {
        mode: source.routine
          ? 'environment'
          : state.claudeTrigger
            ? 'saved'
            : c.env.SLOPWORKS_CONNECTION_KEY
              ? 'available'
              : 'unconfigured',
        test: publicTest(state.claudeProbe),
      },
      backend: source.backend ?? 'Actions',
      machines: state.machines.map(({ digest: _, ...machine }) => machine),
    })
  })
  app.post('/api/autonomy', async (c) => {
    const body = await c.req.json()
    return retryConflict(async () => {
      const { state, save } = await load(c.env)
      changePlan(state, source, body)
      await schedule(c.env, state, save, true, true)
      return c.json({ ok: true })
    })
  })
  app.post('/api/projects/:id/ideas', async (c) => {
    const { state, save } = await load(c.env)
    const p = connected(state, c.req.param('id'))
    const plan = changeIdeas(state, p.id, await c.req.json())
    if (!plan) {
      await save()
      return c.json({ ok: true })
    }
    if (
      !source.files ||
      reserved(state, p.id) ||
      atReviewLimit(state, p.id) ||
      state.runs.some((r) => r.project === p.id && busy(r))
    )
      throw Error('Project busy or no review capacity.')
    const branch = p.github!.branch,
      base = await source.head(p)
    const proposed = promotion(plan, p, state.target?.agent ?? 'Cloud agent', branch)
    const repositories = await remotePins(source, p)
    if (repositories) {
      const key = proposed.idea.file
      const item = pinned(p, { repositories, profileVersion: p.version } as Run).find(
        ({ rev }) => key.startsWith(rev.key + '/') && !rev.readOnly,
      )
      if (!item) throw Error('Idea source changed.')
      const file = key.slice(item.rev.key.length + 1)
      recheckIdea(proposed.idea, {
        [key]: (await source.files(item.repo, item.rev.base, [file]))[file],
      })
    } else recheckIdea(proposed.idea, await source.files(p, base, [proposed.idea.file]))
    const run = enqueue(
      state,
      p,
      { repositories, base, branch },
      { goal: proposed.goal, criteria: '', proposed },
      checkedSource(state),
    )
    linkIdea(plan.group, run.id)
    await schedule(c.env, state, save)
    return c.json({ id: run.id }, 202)
  })
  app.post('/api/settings', async (c) => {
    const { state, save } = await load(c.env)
    const settings = z
      .object({
        timeout: z
          .number()
          .int()
          .min(1)
          .max(source.backend === 'Sandbox' ? 240 : 30)
          .optional(),
        target: target.nullable().optional(),
        reviewer: target.nullable().optional(),
        autoVisualRepair: z.boolean().optional(),
      })
      .parse(await c.req.json())
    if (settings.target !== undefined) {
      if (settings.target?.agent === 'Claude Code Cloud') {
        if (!hasRoutine(state)) throw new Error('Connect Claude Code Cloud in Agents first.')
      } else if (settings.target) machineFor(state, settings.target)
      state.target = settings.target ?? undefined
    }
    if (settings.reviewer !== undefined) {
      if (settings.reviewer?.machine === 'routine') {
        if (!hasRoutine(state)) throw new Error('Connect Claude Code Cloud in Agents first.')
      } else if (settings.reviewer) machineFor(state, settings.reviewer)
      state.reviewer = settings.reviewer ?? undefined
    }
    if (settings.autoVisualRepair !== undefined) state.autoVisualRepair = settings.autoVisualRepair
    if (!state.reviewer) state.autoVisualRepair = false
    if (settings.timeout) state.timeout = settings.timeout
    await schedule(c.env, state, save)
    return c.json({ ok: true })
  })
  app.post('/api/claude', async (c) => {
    const { state, save } = await load(c.env)
    const { action, connection } = z
      .strictObject({
        action: z.enum(['test', 'cancel', 'disconnect']),
        connection: z.unknown().optional(),
      })
      .parse(await c.req.json())
    if (action === 'cancel') {
      if (!probing(state.claudeProbe)) throw rejected()
      delete state.claudeProbe
      await save()
      return c.json({ ok: true })
    }
    if (probing(state.claudeProbe)) throw new Error('A Claude connection test is already running.')
    if (action === 'disconnect' || connection !== undefined) {
      if (source.routine) throw new Error('This connection is managed by Worker settings.')
      if (
        state.visualTasks.some((t) => t.machine === 'routine') ||
        state.runs.some(
          (r) => (r.target?.machine === 'routine' || r.reviewer?.machine === 'routine') && busy(r),
        )
      )
        throw new Error('Finish the active Claude jobs first.')
    }
    if (action === 'disconnect') {
      if (state.reviewer?.machine === 'routine')
        throw new Error('Change the visual reviewer before disconnecting Claude.')
      if (state.target?.machine === 'routine')
        throw new Error('Select and save another builder before disconnecting Claude.')
      delete state.claudeTrigger
      delete state.claudeProbe
      await save()
      return c.json({ ok: true })
    }
    const pending =
      connection === undefined
        ? undefined
        : await sealTrigger(connection, c.env.SLOPWORKS_CONNECTION_KEY)
    const saved = pending ?? state.claudeTrigger
    const fire =
      source.routine ?? (saved && (await savedRoutine(saved, c.env.SLOPWORKS_CONNECTION_KEY)))
    if (!fire) throw new Error('Enter the Fire URL and trigger token first.')
    const id = crypto.randomUUID(),
      secret = randomToken()
    state.claudeProbe = {
      id,
      digest: await digest(secret),
      deadline: Date.now() + 300000,
      status: 'waiting',
      pending,
    }
    await save()
    let session: string | undefined, error: string | undefined
    try {
      session = await fire(id, secret)
    } catch (e) {
      error = (e as Error).message
    }
    await retryConflict(async () => {
      const next = await read(c.env.DB)
      const probe = next.state.claudeProbe
      if (!probe || probe.id !== id) return
      if (session) probe.session = session
      if (error && probe.status === 'waiting') {
        probe.status = 'failed'
        probe.error = error
        delete probe.digest
        delete probe.pending
      }
      await next.save()
    })
    return c.json({ ok: true })
  })
  app.post('/api/runners/pair', async (c) => {
    const { state, save } = await load(c.env)
    const code = randomToken()
    state.pair = { digest: await digest(code), expires: Date.now() + 5 * 60000 }
    await save()
    return c.json({ code, expires: state.pair.expires })
  })
  app.post('/api/runners/:id', async (c) => {
    const { state, save } = await load(c.env)
    const m = find(state.machines, c.req.param('id'))
    const action = z
      .enum(['pause', 'resume', 'revoke'])
      .parse((await c.req.json<{ action: string }>()).action)
    if (action === 'revoke') {
      state.machines.splice(state.machines.indexOf(m), 1)
      for (const task of state.visualTasks)
        if (task.machine === m.id)
          finishVisual(state, task, { status: 'unavailable', reason: 'provider' })
      for (const job of [...state.jobs]) {
        if (job.role === 'build' && find(jobRuns(state), job.run).target?.machine === m.id)
          finishError(state, job, 'Personal runner disconnected.')
      }
      for (const run of jobRuns(state)) {
        if (run.status === 'queued' && run.target?.machine === m.id) {
          interrupted(state, run, 'failed', 'Personal runner disconnected.')
        }
      }
      // Leave the selected target unavailable until explicitly replaced.
      // Disconnecting must never silently switch a subscription to API billing.
    } else m.paused = action === 'pause'
    await schedule(c.env, state, save)
    return c.json({ ok: true })
  })
  app.post('/jobs/personal/:step', async (c) => {
    const claude = c.get('user') === 'claude'
    const denied = () =>
      c.json(
        {
          error: claude
            ? 'Invalid or inactive Claude task credential. Check the current task payload and expiry.'
            : 'Invalid runner credential.',
        },
        403,
      )
    if (!claude && c.get('user') !== 'personal') return denied()
    const token = await digest(
      claude ? c.req.header(taskHeader)! : c.req.header('authorization')!.slice(7),
    )
    const step = c.req.param('step')
    const { state, save, hasQueue } =
      step === 'poll' ? await read(c.env.DB, true) : await load(c.env)
    const runnerInfo = async () => {
      const info = presence.parse(await c.req.json())
      return { ...info, inspect: info.native && c.req.header('X-Slopworks-Inspect') === '1' }
    }
    if (step === 'connect') {
      if (state.pair?.digest !== token || state.pair.expires <= Date.now()) return denied()
      const info = await runnerInfo()
      const secret = randomToken()
      state.machines.push({
        ...info,
        id: crypto.randomUUID(),
        seen: Date.now(),
        digest: await digest(secret),
      })
      delete state.pair
      await save()
      return c.json({ secret })
    }
    const probe = state.claudeProbe
    if (probe && probe.digest === token && probing(probe)) {
      if (!['claim', 'complete', 'failed'].includes(step)) return denied()
      const data = await c.req.json<{
        id: string
        edits?: unknown
        workspaceVersion?: number
        inspect?: boolean
      }>()
      if (data.id !== probe.id) throw rejected()
      if (step === 'claim' && probe.status === 'waiting') {
        probe.native = data.workspaceVersion === 1
        probe.inspect = probe.native && data.inspect === true
        probe.status = 'generating'
        await save()
        return c.json({
          agent: 'Claude Code Cloud',
          deadline: probe.deadline,
          packet: {
            prompt:
              'Slopworks connection test. Return exactly {"edits":[{"path":"connection.txt","content":"connected"}]}. No project access is needed.',
            editable: ['connection.txt'],
          },
        })
      }
      if (probe.status !== 'generating' || step === 'claim') throw rejected()
      if (
        step === 'complete' &&
        checkedEdits(data.edits, ['connection.txt'])['connection.txt']?.trim() === 'connected'
      ) {
        if (probe.pending) state.claudeTrigger = probe.pending
        probe.status = 'passed'
      } else {
        probe.status = 'failed'
        probe.error =
          'Claude claimed the test but did not return the expected response. Check the saved task instructions.'
      }
      delete probe.digest
      delete probe.pending
      await save()
      return c.json({ ok: true })
    }
    const m = claude ? undefined : state.machines.find((m) => m.digest === token)
    const routine = state.jobs.find((j) => j.routineDigest === token)
    const visual = state.visualTasks.find((t) => t.digest === token)
    if (!m && !routine && !visual) return denied()
    const tasks = routine
      ? [routine]
      : state.jobs.filter((j) => j.machine === m?.id && j.deadline > Date.now())
    if (step === 'poll') {
      if (!m) return denied()
      const reviews = state.visualTasks.filter((t) => t.machine === m.id && t.deadline > Date.now())
      if (
        state.jobs.some((j) => j.deadline <= Date.now()) ||
        state.visualTasks.some((t) => t.deadline <= Date.now())
      ) {
        await load(c.env)
        return c.json({
          waiting: [],
          active: [
            ...tasks.filter((j) => j.handoff === 'generating').map(taskId),
            ...reviews.filter((t) => t.claimed).map((t) => t.id),
          ],
        })
      }
      const info = await runnerInfo()
      if (
        Date.now() - m.seen >= 20000 ||
        m.name !== info.name ||
        m.slots !== info.slots ||
        !!m.native !== !!info.native ||
        !!m.inspect !== !!info.inspect ||
        m.agents.join() !== info.agents.join()
      ) {
        Object.assign(m, info, { native: info.native, inspect: info.inspect, seen: Date.now() })
        await save()
        if (hasQueue && !m.paused) {
          const fresh = await load(c.env)
          await schedule(c.env, fresh.state, fresh.save, false)
        }
      }
      const waiting = tasks.filter((j) => j.handoff === 'waiting').map(taskId)
      const active = tasks.filter((j) => j.handoff === 'generating').map(taskId)
      for (const task of reviews) (task.claimed ? active : waiting).push(task.id)
      return c.json({ waiting: m.paused ? [] : waiting, active })
    }
    const data = await c.req.json<{
      id: string
      edits?: unknown
      stats?: unknown
      reason?: string
      workspaceVersion?: number
      capture?: unknown
      sceneModule?: unknown
      proposal?: unknown
      report?: unknown
    }>()
    const review =
      visual ?? (m && state.visualTasks.find((t) => t.id === data.id && t.machine === m.id))
    if (review) {
      if (data.id !== review.id || review.deadline <= Date.now()) return denied()
      const run = find(jobRuns(state), review.run)
      if (!run.reviewer || run.visual?.status !== 'pending') throw rejected()
      const key = 'handoffs/' + review.id + '/input'
      if (step === 'claim' && !review.claimed) {
        if (m) machineFor(state, run.reviewer)
        const input = await c.env.MEDIA.get(key)
        if (!input) throw rejected()
        review.claimed = true
        const session = run.sessions?.find((s) => s.task === review.id)
        if (session) session.status = 'generating'
        await save()
        return c.json({
          agent: run.reviewer.agent,
          packet: await input.json(),
          deadline: review.deadline,
        })
      }
      if (!review.claimed || !['complete', 'failed'].includes(step)) throw rejected()
      if (m) {
        const inspection = state.planning?.find((i) => i.run.id === run.id)
        addReport(state, inspection?.opinion ? subject(state, inspection)! : run, data.stats)
      }
      if (m && step === 'failed' && (data.reason === 'limit' || data.reason === 'login'))
        m.paused = true
      const result =
        step === 'complete'
          ? assessVisual(data.edits, review.code)
          : { status: 'unavailable' as const, reason: 'provider' as const }
      finishVisual(state, review, result)
      const defect = repairDefect(state, run)
      if (defect) {
        try {
          const project = connected(state, run.project)
          if (project.github!.branch !== run.branch || (await source.head(project)) !== run.base)
            run.visualRepairSkipped = 'Visual repair skipped because the branch changed.'
          else if (review.deadline <= Date.now())
            run.visualRepairSkipped = 'The visual review expired before the repair could start.'
          else {
            enqueue(
              state,
              project,
              { base: run.base, branch: run.branch },
              {
                goal: run.goal,
                criteria: run.criteria,
                parent: run,
                feedback: run.feedback,
                visualRepair: defect,
              },
              checkedSource(state),
            )
          }
        } catch {
          run.visualRepairSkipped = 'Visual repair skipped. Check the branch and agent connection.'
        }
      }
      if (defect && !run.visualRepairSkipped) await schedule(c.env, state, save)
      else await save()
      await c.env.MEDIA.delete(key).catch(() => {})
      return c.json({ ok: true })
    }
    const job = tasks.find((j) => taskId(j) === data.id)
    if (!job) return c.json({ error: 'Inactive job.' }, 409)
    const run = find(jobRuns(state), job.run)
    if (run.autonomy) authorizedProject(state, source, run)
    const workspace = workspaceKey(job, run)
    if (workspace && !claude && !(run.native && m?.native && m.id === run.target?.machine))
      return denied()
    if (step === 'workspace' && workspace && job.handoff === 'generating') {
      const archive = await c.env.MEDIA.get(workspace)
      if (!archive) throw rejected()
      c.header('Content-Type', 'application/gzip')
      return c.body(archive.body as unknown as ReadableStream)
    }
    if (step === 'claim' && job.handoff === 'waiting') {
      if (workspace && data.workspaceVersion !== 1) {
        const error = routine
          ? 'Update the saved Claude task prompt in Agents before using repository access.'
          : 'Update the paired runner and restart it before using repository access.'
        finishError(state, job, error)
        await schedule(c.env, state, save)
        await clearWorkspace(c.env.MEDIA, job, run)
        return c.json({ error }, 400)
      }
      const target = run.target
      if (!target) throw rejected()
      if (!routine) machineFor(state, target)
      const input = await c.env.MEDIA.get('handoffs/' + taskId(job) + '/input')
      if (!input) throw rejected()
      job.handoff = 'generating'
      updateSession(run, job, 'generating')
      await save()
      return c.json({
        packet: await input.json(),
        agent: target.agent,
        stage: job.stage,
        deadline: job.deadline,
      })
    }
    if (job.handoff !== 'generating') throw rejected()
    if (m) {
      const inspection = state.planning?.find((i) => i.run.id === run.id)
      addReport(state, inspection?.opinion ? subject(state, inspection)! : run, data.stats)
    }
    if (step === 'complete') {
      const project = authorizedProject(state, source, run)
      let edits
      if (job.stage === 'criteria') {
        try {
          edits = checkedEdits(data.edits, [proofFile])
          setAcceptance(run, parseAcceptance(edits[proofFile] ?? ''))
        } catch (error) {
          const message =
            error instanceof PlanError
              ? error.message
              : 'Expected acceptance criteria in verification.json.'
          finishError(state, job, message)
          await schedule(c.env, state, save)
          return c.json({ error: message }, 422)
        }
      } else {
        edits =
          workspace && !run.discovering
            ? {
                edits: checkedChanges(project, data.edits, run.native),
                report: reportSchema.parse(data.report),
                capture: run.native ? capturePair.safeParse(data.capture).data : undefined,
                sceneModule:
                  run.native && !run.repositories && job.requirements?.[0]?.manual
                    ? sceneSource.safeParse(data.sceneModule).data
                    : undefined,
                proposal:
                  run.native && !run.repositories && project.agentChecks && job.stage === 'build'
                    ? proposal.optional().parse(data.proposal)
                    : undefined,
              }
            : checkedEdits(data.edits, scope(job, permitted(project, run.repositories)))
      }
      job.response = 'handoffs/' + job.id + '/' + crypto.randomUUID()
      await c.env.MEDIA.put(job.response, JSON.stringify(edits))
      job.handoff = 'ready'
      updateSession(run, job, 'complete')
      delete job.routineDigest
    } else if (step === 'failed') {
      const reason = z.enum(['login', 'limit', 'stopped', 'failed']).parse(data.reason)
      if (m && (reason === 'limit' || reason === 'login')) m.paused = true
      if (job.stage === 'challenge') skipChallenge(run, job)
      else
        finishError(
          state,
          job,
          routine
            ? 'Claude Code cloud session failed. Check the routine.'
            : {
                login: 'Sign in on the personal runner, then resume it in Agents.',
                limit: 'Usage limit reached. Resume the runner in Agents after the limit resets.',
                stopped: 'Personal runner stopped.',
                failed: 'Builder failed. Check the personal runner and retry.',
              }[reason],
        )
    } else throw rejected()
    await schedule(c.env, state, save)
    if (step === 'failed' && !state.jobs.includes(job)) await clearWorkspace(c.env.MEDIA, job, run)
    else if (workspace)
      await c.env.MEDIA.delete(workspace).catch(() =>
        console.warn('Could not remove temporary repository archive.'),
      )
    return c.json({ ok: true })
  })
  app.get('/api/projects/repositories', async (c) =>
    c.json({ repositories: await source.repositories() }),
  )
  app.post('/api/projects/inspect', async (c) => {
    const { path, entry } = inspection.parse(await c.req.json())
    return c.json(preview(await source.inspect(path, entry)))
  })
  app.post('/api/projects', async (c) => {
    const { path, profile, base } = connection.parse(await c.req.json())
    const p = configure(await source.inspect(path), crypto.randomUUID(), profile, base)
    const { state, save } = await load(c.env)
    attach(state, p)
    await save()
    return c.json(p)
  })
  app.post('/api/projects/:id/repositories', async (c) => {
    const id = c.req.param('id')
    const input = membership.parse(await c.req.json())
    const fresh =
      input.action === 'save'
        ? configure(
            await source.inspect(input.path),
            crypto.randomUUID(),
            input.profile,
            input.base,
          )
        : undefined
    const { state, save } = await load(c.env)
    const next = modify(state, id, input, reserved(state, id), fresh)
    await save()
    return c.json(next)
  })
  app.post('/api/projects/:id/disconnect', async (c) => {
    const { state, save } = await load(c.env)
    if (reserved(state, c.req.param('id'))) throw Error('Stop Autonomy before disconnecting.')
    disconnect(state, c.req.param('id'))
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/memory', async (c) => {
    const { state, save } = await load(c.env)
    updateMemory(state, c.req.param('id'), await c.req.json())
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/runs/:id/outcome', async (c) => {
    const { state, save } = await load(c.env)
    followup(state, c.req.param('id'), await c.req.json())
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/preferences', async (c) => {
    const { state, save } = await load(c.env)
    updatePreferences(state, c.req.param('id'), await c.req.json())
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/settings', async (c) => {
    const { profile, base, keep, taskLimit } = settings
      .extend({ keep: z.array(z.uuid()).max(8).optional() })
      .parse(await c.req.json())
    const id = c.req.param('id')
    const initial = connected((await read(c.env.DB)).state, id)
    const updated = configure(await source.inspect(initial.path), id, profile, base)
    const { state, save } = await load(c.env)
    const p = connected(state, id)
    if (
      reserved(state, p.id) ||
      state.runs.some((r) => r.project === p.id && busy(r) && r.autonomy)
    )
      throw new Error('Finish this project’s automated session before editing its settings.')
    keepRegressions(updated, p, keep)
    if (initial.version !== p.version) throw Error('Project settings changed.')
    updated.taskLimit = taskLimit ?? p.taskLimit
    state.projects[state.projects.indexOf(p)] = retainLinks(p, updated)
    preserveBuildProfiles(state, p)
    await schedule(c.env, state, save)
    return c.json(updated)
  })
  async function schedule(
    env: Bindings,
    state: Records,
    save: () => Promise<void>,
    changed = true,
    wake = false,
  ) {
    if (resolveDependencies(state)) changed = true
    if (advanceReviews(state, source)) changed = true
    if (await advanceSessions(state, source, wake)) changed = true
    // Decisions supersede advisory calls immediately, including from another tab.
    // Release their slot in the same transaction that queues the new revision.
    for (const item of state.planning ?? []) {
      if (!item.opinion || item.run.status === 'failed') continue
      try {
        subject(state, item)
      } catch {
        const job = state.jobs.find((j) => j.run === item.run.id)
        if (job) {
          remove(state, job)
          ;(state.discard ??= []).push(job)
        }
        delete item.request
        delete item.answer
        item.run.status = 'failed'
        item.run.error = 'This review has changed. Reopen Checks.'
        item.expires = Date.now() + 5 * 60000
        changed = true
      }
    }
    const { starts } = await reserve(state, source.backend === 'Sandbox')
    if (state.planning?.some((item) => queued(item.run)))
      throw Error('All runner slots are busy. Try again when a slot is free.')
    if (!changed && !starts.length) return
    await save()
    // A stopped session invalidates every callback with the same D1 write.
    // Wait for that write before deleting the private inputs of its tasks.
    if (state.discard?.length) await clearHandoffs(env.MEDIA, state.discard)
    const retired = state.originals?.filter((run) => !busy(run)).map((run) => originalKey(run.id))
    if (retired?.length)
      await env.MEDIA.delete(retired).catch(() =>
        console.warn('Could not remove temporary previews.'),
      )
    // Only the writer that won the version check can dispatch a reservation.
    await Promise.all(
      starts.map(({ job, repo, personal, secret }) => dispatch(env, job, repo, personal, secret)),
    )
  }
  async function retryConflict<T>(operation: () => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await operation()
      } catch (e) {
        if (
          attempt >= 4 ||
          !(e instanceof Error) ||
          e.message !== 'Review changed. Refresh and retry.'
        )
          throw e
      }
    }
  }
  async function dispatch(
    env: Bindings,
    job: Job,
    repo: string,
    personal: boolean,
    secret?: string,
  ) {
    try {
      await source.dispatch(job, repo, personal, secret)
    } catch {
      // The request that created this job already committed. Never replay it
      // if another job completes while we record a dispatch failure.
      await retryConflict(async () => {
        const { state, save } = await read(env.DB)
        const pending = state.jobs.find((j) => j.id === job.id)
        if (!pending || pending.claimed) return
        finishError(state, pending, 'Job dispatch failed. Check runner settings.')
        await schedule(env, state, save)
      }).catch(() => {
        throw new Error('Unable to record dispatch failure. Check Activity.')
      })
    }
  }
  app.on(
    'POST',
    [
      '/api/projects/:id/refine',
      '/api/projects/:id/preview',
      '/api/projects/:id/context',
      '/api/projects/discover',
      '/api/projects/test',
      '/api/runs/:id/opinion',
    ],
    async (c) => {
      const body = await c.req.json()
      const kind = c.req.path.split('/').at(-1) as Planning['kind']
      return retryConflict(async () => {
        const { state, save } = await load(c.env)
        if (kind === 'refine') checkedSource(state)
        const item = await beginInspection(state, source, kind, c.req.param('id') ?? '', body)
        await schedule(c.env, state, save)
        return c.json({ ticket: item.run.id }, 202)
      })
    },
  )
  app.on('POST', ['/api/inspections/:ticket', '/api/projects/:id/refine/:ticket'], async (c) => {
    const { cancel } = z.strictObject({ cancel: z.boolean().optional() }).parse(await c.req.json())
    const { id, ticket } = c.req.param()
    return retryConflict(async () => {
      const { state, save } = await load(c.env)
      const item = state.planning?.find(
        (item) =>
          item.run.id === ticket && (!id || (item.run.project === id && item.kind === 'refine')),
      )
      if (!item) return c.json({ error: 'Inspection expired. Please try again.' }, 404)
      const job = state.jobs.find((job) => job.run === ticket)
      if (!cancel && job) return c.json({ ticket }, 202)
      if (job) remove(state, job)
      let error: string | undefined
      let answer = item.answer
      if (!cancel && answer) {
        try {
          await freshInspection(state, source, item)
          const review = subject(state, item)
          if (review && item.opinion) {
            const verdict = opinionVerdict.parse(answer)
            review.secondOpinion = { ...item.opinion.input, ...verdict }
            answer = review.secondOpinion
          }
        } catch (e) {
          error = (e as Error).message
        }
      }
      const discard = cancel || error || !answer || item.kind !== 'preview'
      if (discard) state.planning = state.planning!.filter((entry) => entry !== item)
      await schedule(c.env, state, save)
      if (job)
        await Promise.all([clearWorkspace(c.env.MEDIA, job, item.run), destroyRuntime(c.env, job)])
      if (discard && item.kind === 'preview' && item.screenshot)
        await c.env.MEDIA.delete(previewKey(item.screenshot))
      if (cancel) return c.json({ ok: true })
      if (error || !answer)
        return c.json(
          { error: error ?? item.run.error ?? 'Inspection stopped. Please retry.' },
          400,
        )
      return c.json(item.kind === 'opinion' ? answer : { ...answer, base: item.run.base })
    })
  })
  app.get('/api/projects/:id/preview/:token', async (c) => {
    const { state } = await load(c.env)
    const { id, token } = c.req.param()
    previewFor(state, source, token, connected(state, id))
    const image = await c.env.MEDIA.get(previewKey(token))
    if (!image) return c.notFound()
    return c.body(image.body as unknown as ReadableStream, 200, {
      'Content-Type': 'image/png',
      'Cache-Control': 'private, no-store',
    })
  })
  app.post('/api/runs', async (c) => {
    const data = directTask(await c.req.json())
    const initial = await load(c.env)
    const project = connected(initial.state, data.project)
    assertScope(project, undefined, data.version)
    const repositories = await remotePins(source, project, data.repositories)
    const base = repositories?.[0].base ?? (await source.head(project))
    return retryConflict(async () => {
      const { state, save } = await read(c.env.DB)
      const p = connected(state, data.project)
      if (
        JSON.stringify(project) !== JSON.stringify(p) ||
        initial.state.autoVisualRepair !== state.autoVisualRepair ||
        JSON.stringify(initial.state.reviewer) !== JSON.stringify(state.reviewer) ||
        JSON.stringify(initial.state.target) !== JSON.stringify(state.target) ||
        initial.state.timeout !== state.timeout
      )
        throw new Error('Settings changed. Review them before starting.')
      if (reserved(state, p.id)) throw Error('This project already has a job in progress.')
      const preview = data.screenshot
        ? previewFor(state, source, data.screenshot, p, base)
        : undefined
      const run = enqueue(
        state,
        p,
        { repositories, branch: repositories?.[0].branch ?? p.github!.branch, base },
        data,
        checkedSource(state),
      )
      if (preview?.screenshot) {
        const image = await c.env.MEDIA.get(previewKey(preview.screenshot))
        if (!image) throw Error('Preview the app again.')
        await c.env.MEDIA.put(originalKey(run.id), image.body)
        run.screenshots = true
        state.planning = state.planning!.filter((entry) => entry !== preview)
      }
      try {
        await schedule(c.env, state, save)
      } catch (error) {
        if (preview) await c.env.MEDIA.delete(originalKey(run.id))
        throw error
      }
      if (preview?.screenshot) await c.env.MEDIA.delete(previewKey(preview.screenshot))
      return c.json({ id: run.id, status: run.status }, 202)
    })
  })
  app.get('/api/runs/:id/head', async (c) => {
    const { state } = await read(c.env.DB)
    const run = find(jobRuns(state), c.req.param('id'))
    const project = connected(state, run.project)
    return c.json(
      run.repositories
        ? await remoteStatus(source, project, run)
        : { head: await source.head(project) },
    )
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment, edit, saveCheck, reviewMs } = decision.parse(
      await c.req.json(),
    )
    const initial = await load(c.env)
    let first = true
    return retryConflict(async () => {
      const { state, save } = first ? initial : await load(c.env)
      first = false
      if (
        (action === 'redirect' || action === 'rerecord' || action === 'retry') &&
        (initial.state.autoVisualRepair !== state.autoVisualRepair ||
          JSON.stringify(initial.state.reviewer) !== JSON.stringify(state.reviewer) ||
          JSON.stringify(initial.state.target) !== JSON.stringify(state.target) ||
          initial.state.timeout !== state.timeout)
      )
        throw new Error('Settings changed. Review them before continuing.')
      const run = find(state.runs, c.req.param('id'))
      if (reserved(state, run.project)) throw Error('Project reserved by a discovery session.')
      const p = connected(state, run.project)
      checkFeedback(action, region, moment)
      const job = state.jobs.find((j) => j.run === run.id)
      if (action === 'dismiss') {
        dismiss(run)
        await save()
        return c.json({ ok: true })
      }
      // Hosted runs do not keep a conversation to reply to yet.
      if (action === 'reply') throw rejected()
      if (action === 'retry') {
        const request = retryInput(run, parentRun(state, run), edit)
        assertScope(p, run)
        const repositories = await remotePins(
          source,
          p,
          run.repositories?.map((x) => x.id),
        )
        const base = repositories?.[0].base ?? (await source.head(p))
        const branch = repositories?.[0].branch ?? p.github!.branch
        const next = enqueue(
          state,
          p,
          { repositories, base, branch },
          request,
          run.refresh ? source : checkedSource(state),
        )
        if (next.saved && !(await c.env.MEDIA.head(bundleKey(run))))
          throw new Error('Saved candidate expired. Use Edit & retry to rebuild.')
        await schedule(c.env, state, save)
        return c.json({ id: next.id, status: next.status }, 202)
      }
      if (action === 'cancel') {
        if (
          run.autonomy &&
          busy(run) &&
          run.status !== 'publishQueued' &&
          run.status !== 'publishing'
        ) {
          const session = state.autonomy?.sessions.find((s) => s.id === run.autonomy && !s.ended)
          if (!session) throw rejected()
          changePlan(state, source, { action: 'stop', id: session.plan })
          await schedule(c.env, state, save)
          return c.json({ ok: true })
        }
        if (queued(run)) {
          if (run.status === 'publishQueued') run.status = 'review'
          else interrupted(state, run, 'cancelled', 'Stopped by you.')
          delete run.saveRegression
        } else {
          if (!job || job.role !== 'build') throw rejected()
          interrupted(state, run, 'cancelled', 'Stopped by you.')
          updateSession(run, job, 'stopped')
          remove(state, job)
        }
        await schedule(c.env, state, save)
        if (job)
          await Promise.all([clearWorkspace(c.env.MEDIA, job, run), destroyRuntime(c.env, job)])
      } else {
        checkReview(state, run, action, saveCheck)
        if (!run.candidate || !run.checks?.length) throw rejected()
        const selected = run
        recordReviewTime(run, reviewMs)
        if (action === 'approve') {
          run.saveRegression = saveCheck ? regression(p, selected) : undefined
          delete run.autoVisualRepair
          if (run.error && !run.publicationFailures?.length)
            run.publicationFailures = [{ time: run.time, error: run.error }]
          delete run.dismissed
          const sha = await remoteHead(source, p, run)
          if (sha === selected.candidate) {
            approved(state, p, run)
            await schedule(c.env, state, save)
          } else {
            if (sha !== run.base)
              throw new Error('Branch changed. Open Approve again to update this review.')
            run.status = 'publishQueued'
            delete run.error
            await schedule(c.env, state, save)
          }
        } else if (action === 'reject') {
          rejectReview(run, reason)
          await schedule(c.env, state, save)
        } else {
          const repositories = await remotePins(
            source,
            p,
            run.repositories?.map((r) => r.id),
          )
          const base = repositories?.[0].base ?? (await source.head(p))
          enqueue(
            state,
            p,
            { repositories, base, branch: repositories?.[0].branch ?? p.github!.branch },
            revisionInput(run, action, reason, region, moment),
            action === 'refresh' ? source : checkedSource(state),
          )
          await schedule(c.env, state, save)
        }
      }
      return c.json({ ok: true })
    })
  })
  app.get('/api/media/:id/:file', async (c) => {
    const { id, file } = c.req.param()
    const data = await c.env.DB.prepare('SELECT value FROM records WHERE key IN (?,?)')
      .bind('run:' + id, 'option:' + id)
      .first<string>('value')
    if (!data) return c.notFound()
    const run: Run = JSON.parse(data)
    if (!run.checks?.length || !evidence(run).includes(file)) return c.notFound()
    const key = evidenceKey(run, file)
    const info = await c.env.MEDIA.head(key)
    if (!info) return c.notFound()
    const size = info.size
    const range = c.req.header('Range')
    let start = 0,
      end = size - 1
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (m) {
        start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
        if (m[1] && m[2]) end = Math.min(end, Number(m[2]))
      }
      if (!m || start > end) return c.body(null, 416, { 'Content-Range': 'bytes */' + size })
      c.header('Content-Range', `bytes ${start}-${end}/${size}`)
    }
    const obj = await c.env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } })
    if (!obj || !('body' in obj)) return c.notFound()
    c.header('Content-Type', file.endsWith('.webm') ? 'video/webm' : 'image/png')
    c.header('Accept-Ranges', 'bytes')
    c.header('Content-Length', String(end - start + 1))
    return c.body(obj.body as unknown as ReadableStream, range ? 206 : 200)
  })
  // The owner cannot call these routes. A runner can only act on the currently
  // dispatched job of its role. Closed and cancelled jobs never accept results.
  app.all('/jobs/:id/:step', async (c) => {
    const { id, step } = c.req.param()
    const { state, save } = await load(c.env)
    const job = state.jobs.find((j) => j.id === id)
    if (
      !job ||
      (job.digest
        ? c.get('user') !== 'sandbox' ||
          (await digest(c.req.header('authorization')!.slice(7))) !== job.digest
        : job.role !== c.get('user'))
    )
      return c.json({ error: 'Inactive job.' }, 409)
    const run = find(jobRuns(state), job.run)
    const method = c.req.method
    // A claim can fail before the sandbox has credentials for its subsequent
    // callbacks. Close stale work here so no reservation lingers until expiry.
    let project: Project
    let discovery: ReturnType<typeof discoverQuery> | undefined
    let inspection: InspectionRequest | undefined
    let review: Run | undefined
    const planning = state.planning?.find((item) => item.run.id === run.id)
    try {
      project =
        planning?.setup ??
        (job.role === 'build'
          ? authorizedProject(state, source, run)
          : connected(state, run.project))
      if (planning && method === 'POST' && step !== 'failed') {
        checkPlanning(state, source, planning)
        if (step === 'claim' && !job.claimed) {
          inspection = planning.request
          delete planning.request
          if (!inspection) throw rejected()
          if (inspection.kind === 'opinion')
            review = opinionSubject(subject(state, planning)!, inspection.input.screenshots)
        }
      }
      if (run.autonomy && job.role === 'build' && method === 'POST') {
        if (step === 'claim' && !job.claimed) {
          if (run.discovering) discovery = discoverQuery(state, run)
          await checkSession(state, source, run)
        } else if (step === 'verified' && job.claimed) await checkSession(state, source, run)
      }
    } catch (e) {
      if ((run.autonomy || run.discovering) && job.role === 'build') {
        finishError(state, job, (e as Error).message)
        await schedule(c.env, state, save)
        await clearWorkspace(c.env.MEDIA, job, run)
      }
      throw e
    }
    const parent = job.role === 'build' ? parentRun(state, run) : undefined
    if (step === 'claim' && method === 'POST') {
      if (job.claimed) throw rejected()
      job.claimed = true
      if (discovery) {
        const target = run.target
        if (target && personalAccess(state, target).inspect) run.native = true
      }
      if (job.role === 'build')
        job.deadline = Math.min(job.deadline, Date.now() + (job.timeout ?? state.timeout) * 60000)
      await save()
      return c.json({
        job,
        run,
        project,
        parent,
        discovery,
        inspection,
        runtime: c.env.SANDBOX ? 'container' : 'process',
        review,
      })
    }
    if (!job.claimed) throw rejected()
    if (method === 'GET' && step === 'active') return c.json({ ok: true })
    if (
      step === 'original.png' &&
      method === 'GET' &&
      job.role === 'build' &&
      (run.screenshots || (planning?.kind === 'refine' && planning.screenshot))
    ) {
      const key = planning?.screenshot ? previewKey(planning.screenshot) : originalKey(run.id)
      const image = await c.env.MEDIA.get(key)
      if (!image) throw rejected()
      return c.body(image.body as unknown as ReadableStream)
    }
    if (planning?.opinion?.input.screenshots && method === 'GET' && step.endsWith('.png')) {
      const reviewed = subject(state, planning)!
      if (!evidence(reviewed).includes(step)) throw rejected()
      const image = await c.env.MEDIA.get(evidenceKey(reviewed, step))
      if (!image) throw rejected()
      return c.body(image.body as unknown as ReadableStream)
    }
    if (step === 'inspected' && method === 'POST' && planning) {
      if (run.target && (job.stage !== 'discover' || job.handoff !== 'ready' || !job.response))
        throw rejected()
      const { result, stats } = z
        .strictObject({ result: z.unknown(), stats: z.unknown().optional() })
        .parse(await c.req.json())
      if (!run.target) addReport(state, run, stats, job.requests ?? 0)
      const image = finishInspection(planning, result)
      if (image && planning.screenshot) {
        const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0))
        await c.env.MEDIA.put(previewKey(planning.screenshot), bytes)
      }
      remove(state, job)
      await schedule(c.env, state, save)
      await clearWorkspace(c.env.MEDIA, job, run)
      return c.json({ ok: true })
    }
    if (
      step === 'sources' &&
      method === 'POST' &&
      run.discovering &&
      run.autonomy &&
      !job.discoveryDigest &&
      !planning
    ) {
      const inputs = discoverySourceSchema.parse(await c.req.json())
      const { prompt } = discoveryRequest(state, source, run, inputs)
      job.sourceDigest = await digest(JSON.stringify(inputs))
      job.discoveryDigest = await digest(prompt)
      await save()
      return c.json({ prompt })
    }
    if (
      run.discovering &&
      !(planning && planning.kind !== 'opinion' && step.startsWith('runtime-')) &&
      !['prepare', 'edits', 'discovered', 'failed', 'usage', 'workspace-discover'].includes(step)
    )
      throw rejected()
    if (step === 'usage' && method === 'POST' && !run.target && job.role === 'build') {
      const { retry, native } = z
        .strictObject({ retry: z.boolean(), native: z.boolean().optional() })
        .parse(await c.req.json())
      if (native && !run.discovering) run.native = true
      if (run.discovering && run.usage?.calls) throw rejected()
      charge(state, run, retry)
      job.requests = (job.requests ?? 0) + 1
      await save()
      return c.json({ ok: true })
    }
    if (step === 'discovered' && method === 'POST' && !planning) {
      const { raw, stats, inputs } = z
        .strictObject({
          inputs: discoverySourceSchema,
          raw: z.string().max(16000),
          stats: z.unknown().optional(),
        })
        .parse(await c.req.json())
      if (!run.target) addReport(state, run, stats, job.requests ?? 0)
      if ((await digest(JSON.stringify(inputs))) !== job.sourceDigest) throw rejected()
      await checkSession(state, source, run)
      await discovered(state, source, job, run, raw, inputs)
      await schedule(c.env, state, save)
      await clearWorkspace(c.env.MEDIA, job, run)
      return c.json({ ok: true })
    }
    if (step.startsWith('runtime-')) {
      const sandbox = c.env.SANDBOX
      if (run.repositories) {
        if (step === 'runtime-start' && !job.runtime && method === 'POST')
          job.runtimeRepo = z.object({ repo: z.string() }).parse(await c.req.json()).repo
        const target = pinned(project, run).find((x) => x.rev.id === job.runtimeRepo)
        if (!target || target.rev.readOnly) throw rejected()
        project = target.repo
      }
      const runner = project.runner
      if (
        !sandbox ||
        !job.digest ||
        job.role !== 'build' ||
        (run.status !== 'building' && run.status !== 'verifying') ||
        !runner ||
        runner.kind === 'cli' ||
        !runner.web
      )
        throw rejected()
      const action = step.slice(8)
      if (action === 'start' && method === 'POST' && !job.runtime) {
        job.runtime = 'runtime-' + crypto.randomUUID()
        await save()
        const res = await sandbox.getByName(job.runtime).fetch('https://internal/runtime/start', {
          method: 'POST',
          body: JSON.stringify({
            deadline: job.deadline,
            config: {
              web: runner.web,
              setup: runner.setup,
              check: runner.check,
              entry: project.entry,
            },
          }),
        })
        if (!res.ok) throw new Error('Could not launch verifier app container.')
        return c.json({ ok: true })
      }
      if (!job.runtime) throw rejected()
      if (action === 'stop' && method === 'POST') {
        await destroyRuntime(c.env, job)
        delete job.runtime
        await save()
        return c.json({ ok: true })
      }
      if (!(
        (action === 'status' && method === 'GET') ||
        (action === 'init' && method === 'PUT') ||
        (action === 'request' && method === 'POST')
      ))
        throw rejected()
      const length = Number(c.req.header('content-length'))
      if (
        method !== 'GET' &&
        (!Number.isSafeInteger(length) ||
          length <= 0 ||
          length > (action === 'init' ? 64 : 2) * 1024 * 1024)
      )
        throw rejected()
      // Only the request body crosses the boundary. Never relay job headers.
      const res = await sandbox.getByName(job.runtime).fetch('https://internal/runtime/' + action, {
        method,
        body: c.req.raw.body as unknown as WorkerStream | null,
        redirect: 'manual',
      })
      if (action === 'status' && res.status === 503) return c.json({ phase: 'starting' })
      if (!res.ok) throw new Error('App container unavailable.')
      return c.body(res.body as unknown as ReadableStream)
    }
    if (
      job.role === 'build' &&
      run.target &&
      (run.status === 'building' || run.status === 'verifying')
    ) {
      if (
        (method === 'PUT' || method === 'POST') &&
        (step === 'workspace-build' || step === 'workspace-repair' || step === 'workspace-discover')
      ) {
        const stage =
          step === 'workspace-discover'
            ? 'discover'
            : step === 'workspace-build'
              ? 'build'
              : 'repair'
        const key = workspaceKey(job, run, stage)
        if (
          !key ||
          (!project.repository && !run.native) ||
          run.rerecord ||
          (job.verificationRetry && stage === 'build') ||
          (stage !== 'repair'
            ? run.status !== 'building' || job.stage === stage
            : run.status !== 'verifying' || job.repaired)
        )
          throw rejected()
        // Upload large native workspaces in bounded requests. Only a completed
        // R2 object can be handed to the paired runner or cloud routine.
        const media = c.env.MEDIA
        if (method === 'POST') {
          if (!run.native) throw rejected()
          const { parts } = z
            .strictObject({
              parts: z
                .array(
                  z.strictObject({
                    partNumber: z.number().int().min(1).max(workspaceMaxParts),
                    etag: z.string().min(1).max(256),
                  }),
                )
                .min(2)
                .max(workspaceMaxParts)
                .optional(),
            })
            .parse(await c.req.json())
          if (!parts) {
            if (job.upload || (await media.head(key))) throw rejected()
            const upload = await media.createMultipartUpload(key)
            job.upload = { key, id: upload.uploadId }
            try {
              await save()
            } catch (error) {
              await upload.abort().catch(() => {})
              throw error
            }
          } else {
            if (job.upload?.key !== key || parts.some((p, i) => p.partNumber !== i + 1))
              throw rejected()
            // If D1 conflicted after completion, a retry only needs to clear the reservation.
            if (!(await media.head(key)))
              await media.resumeMultipartUpload(key, job.upload.id).complete(parts)
            delete job.upload
            await save()
          }
          return c.json({ ok: true })
        }
        const part = Number(c.req.query('part'))
        if (job.upload || c.req.query('part') !== undefined) {
          const size = Number(c.req.header('content-length'))
          if (
            job.upload?.key !== key ||
            !Number.isInteger(part) ||
            part < 1 ||
            part > workspaceMaxParts ||
            !Number.isSafeInteger(size) ||
            size <= 0 ||
            size > workspacePartBytes ||
            !c.req.raw.body
          )
            throw rejected()
          const upload = media.resumeMultipartUpload(key, job.upload.id)
          return c.json(await upload.uploadPart(part, c.req.raw.body as unknown as WorkerStream))
        }
        const size = Number(c.req.header('content-length'))
        if (!Number.isSafeInteger(size) || size <= 0 || size > 64 * 1024 * 1024 || !c.req.raw.body)
          throw new Error('Repository archive exceeds 64 MiB.')
        const written = await c.env.MEDIA.put(
          key,
          c.req.raw.body as unknown as Parameters<R2Bucket['put']>[1],
          { onlyIf: { etagDoesNotMatch: '*' } },
        )
        if (!written) throw rejected()
        return c.json({ ok: true })
      }
      if (method === 'POST' && step === 'skip-challenge' && job.stage === 'challenge') {
        if (!job.response) {
          skipChallenge(run, job)
          await save()
        }
        return c.json({ ok: true })
      }
      if (method === 'POST' && step === 'prepare') {
        const { stage, requirements, prompt, image, editable, effort } = z
          .strictObject({
            stage: z
              .enum(['discover', 'criteria', 'build', 'plan', 'repair', 'challenge', 'investigate'])
              .default('build'),
            effort: z.enum(['standard', 'high']).optional(),
            requirements: acceptance.optional(),
            editable: z
              .array(z.string().max(400))
              .min(1)
              .max(permitted(project, run.repositories).length + 2)
              .optional(),
            prompt: z.string().min(1).max(200000),
            image: z.string().max(12000000).optional(),
          })
          .parse(await c.req.json())
        if (
          (run.visualRepair &&
            stage !== 'build' &&
            stage !== 'investigate' &&
            stage !== 'challenge') ||
          job.stage === 'challenge'
        )
          throw rejected()
        if (job.verificationRetry && stage === 'build' && run.status === 'building')
          return c.json({ ok: true })
        const browser = project.runner?.kind === 'browser' || !!run.repositories
        if (job.handoff && job.handoff !== 'ready') throw rejected()
        // Each reply is scoped to one stage. Rotate IDs before dispatching
        // another prompt so a late reply cannot satisfy the next request.
        if (stage === 'discover' || run.discovering) {
          if (
            stage !== 'discover' ||
            !run.discovering ||
            job.handoff ||
            (planning
              ? (planning.kind !== 'refine' && planning.kind !== 'opinion') ||
                !!image !== !!(planning.screenshot || planning.opinion?.input.screenshots)
              : !!image || (await digest(prompt)) !== job.discoveryDigest)
          )
            throw rejected()
        } else if (stage === 'investigate') {
          if (
            job.investigation ||
            (job.stage !== 'build' && job.stage !== 'repair') ||
            !job.suppliedFiles?.includes('@investigate') ||
            !job.response ||
            requirements ||
            editable ||
            image
          )
            throw rejected()
          const prior = await c.env.MEDIA.get(job.response)
          const reply = prior && (await prior.json<Record<string, string>>())
          if (!reply || !reply['@investigate'] || Object.keys(reply).length !== 1) throw rejected()
          job.investigation = job.stage
          run.investigated = true
          delete job.verificationRetry
        } else if (job.stage === 'investigate') {
          if (
            stage !== job.investigation ||
            !editable ||
            (stage === 'build' && JSON.stringify(job.requirements) !== JSON.stringify(requirements))
          )
            throw rejected()
        } else if (stage === 'challenge') {
          if (
            run.refresh ||
            run.rerecord ||
            !job.handoff ||
            run.status !== 'verifying' ||
            requirements ||
            editable
          )
            throw rejected()
        } else if (stage === 'criteria') {
          if (!browser || job.handoff || run.status !== 'building') throw rejected()
        } else if (stage === 'build') {
          if (
            run.rerecord ||
            run.status !== 'building' ||
            (job.handoff && (job.stage !== 'criteria' || !requirements))
          )
            throw rejected()
          if (run.requirements && JSON.stringify(run.requirements) !== JSON.stringify(requirements))
            throw rejected()
          job.requirements = requirements
        } else {
          if (
            (stage !== 'plan' && stage !== 'repair') ||
            !browser ||
            run.status !== 'verifying' ||
            !job.handoff
          )
            throw rejected()
          if (stage === 'repair') {
            if (job.repaired || run.rerecord || run.resume === 'verification') throw rejected()
            job.repaired = true
            if (run.autoEffort) run.effort = 'high'
          } else {
            if ((job.plans ?? 0) >= 2) throw rejected()
            job.plans = (job.plans ?? 0) + 1
            if (job.plans > 1 && run.autoEffort) run.autoEffort.replanned = true
          }
        }
        const previous = job.handoff ? { ...job } : undefined
        if (job.handoff) job.task = crypto.randomUUID()
        delete job.response
        delete job.routineDigest
        job.stage = stage
        delete job.suppliedFiles
        if (editable) {
          const allowed = new Set(scope(job, permitted(project, run.repositories)))
          if (run.effort === 'high' && !run.investigated) allowed.add('@investigate')
          if (project.agentChecks && !run.repositories && stage === 'build')
            allowed.add('@verification')
          if (
            run.repository ||
            run.native ||
            (stage !== 'build' && stage !== 'repair') ||
            new Set(editable).size !== editable.length ||
            editable.some((f) => !allowed.has(f))
          )
            throw rejected()
          job.suppliedFiles = editable
        }
        const archive = workspaceKey(job, run)
        if (archive && ((!project.repository && !run.native) || !(await c.env.MEDIA.head(archive))))
          throw rejected()
        await c.env.MEDIA.put(
          'handoffs/' + taskId(job) + '/input',
          JSON.stringify(
            archive
              ? {
                  prompt,
                  image,
                  effort,
                  workspace: true,
                  inspect: run.discovering,
                  plain: !!run.layers,
                  scene:
                    layered(run, 'captures') &&
                    !run.repositories &&
                    !!job.requirements?.[0]?.manual &&
                    project.entry === 'index.html',
                  agentChecks: !!project.agentChecks && !run.repositories && stage === 'build',
                }
              : {
                  prompt,
                  image,
                  effort,
                  editable: scope(job, permitted(project, run.repositories)),
                },
          ),
        )
        job.handoff = 'waiting'
        charge(
          state,
          planning?.opinion ? subject(state, planning)! : run,
          (stage === 'repair' && previous?.stage !== 'investigate') ||
            (stage === 'plan' && (job.plans ?? 0) > 1),
        )
        const callback = run.target.machine === 'routine' ? randomToken() : undefined
        const task = taskId(job)
        if (callback) {
          job.routineDigest = await digest(callback)
          run.sessions ??= []
          run.sessions.push({ task, stage, status: 'waiting' })
        }
        await save()
        if (previous) await clearHandoffs(c.env.MEDIA, [previous])
        if (callback) {
          // A D1 conflict after a successful launch must never start a second session.
          let session: string | undefined
          try {
            const fire =
              source.routine ??
              (state.claudeTrigger &&
                (await savedRoutine(state.claudeTrigger, c.env.SLOPWORKS_CONNECTION_KEY)))
            if (!fire) throw new Error('Connect Claude Code Cloud in Agents first.')
            session = await fire(task, callback)
          } catch (e) {
            await retryConflict(async () => {
              const next = await read(c.env.DB)
              const active = next.state.jobs.find(
                (j) => j.id === job.id && taskId(j) === task && j.handoff === 'waiting',
              )
              if (!active) return
              if (active.stage === 'challenge')
                skipChallenge(
                  jobRuns(next.state).find((r) => r.id === active.run)!,
                  active,
                )
              else finishError(next.state, active, (e as Error).message)
              await schedule(c.env, next.state, next.save)
              await clearWorkspace(c.env.MEDIA, active, run)
            })
            throw rejected()
          }
          if (!session) return c.json({ ok: true, task })
          await retryConflict(async () => {
            const next = await read(c.env.DB)
            const item = jobRuns(next.state)
              .find((r) => r.id === run.id)
              ?.sessions?.find((s) => s.task === task)
            if (!item) return
            item.id = session
            await next.save()
          }).catch(() => {
            // The assignment is already live. Losing its optional link should
            // not fail the build or trigger another provider invocation.
            console.warn('Could not save a Claude session link.')
          })
        }
        return c.json({ ok: true, task })
      }
      if (method === 'GET' && step === 'edits') {
        if (!job.response && job.stage === 'challenge' && job.handoff === 'ready') return c.json({})
        if (!job.response) return c.body(null, 204)
        const output = await c.env.MEDIA.get(job.response)
        if (!output) throw rejected()
        if (!run.discovering && workspaceKey(job, run)) {
          const { edits, report, capture, sceneModule, proposal } = await output.json<{
            edits: unknown
            report: unknown
            capture?: unknown
            sceneModule?: unknown
            proposal?: unknown
          }>()
          return c.json({
            edits: checkedChanges(project, edits, run.native),
            report: reportSchema.parse(report),
            capture,
            sceneModule,
            proposal,
          })
        }
        return c.json(
          checkedEdits(await output.json(), scope(job, permitted(project, run.repositories))),
        )
      }
    }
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
      if (!row?.rev.candidate || (await source.head(row.repo)) !== row.rev.candidate)
        throw rejected()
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
    if (method !== 'POST') throw rejected()
    let launch: Awaited<ReturnType<typeof prepareVisual>>
    if (step === 'failed') {
      const { error, stats, replanned } = z
        .object({
          error: z.string().max(600),
          stats: z.unknown().optional(),
          replanned: z.boolean().optional(),
        })
        .parse(await c.req.json())
      if (!run.target) addReport(state, run, stats, job.requests ?? 0)
      if (replanned && run.autoEffort) run.autoEffort.replanned = true
      finishError(state, job, error)
    } else if (step === 'verified' && job.role === 'build' && run.status === 'verifying') {
      if (job.runtime) throw rejected()
      const { sheet, stats, replanned, ...data } = result.parse(await c.req.json())
      if (!run.target) addReport(state, run, stats, job.requests ?? 0)
      if (
        !run.native &&
        !!data.builderReport !== !!(run.repository && !run.refresh && !run.rerecord)
      )
        throw rejected()
      if (run.saved && data.candidate !== run.saved.sha) throw rejected()
      if (data.candidate === run.base || (run.target && job.handoff !== 'ready')) throw rejected()
      // A plain task delivers a finished change even when its checks did not
      // pass. It must say so and cannot claim a completed demo.
      const incomplete = checksFailed(data.verification)
      if (incomplete && (!advisory(run) || (data.feature && !run.repositories))) throw rejected()
      if (run.repositories) {
        const main = pinned(project, run).find((r) => r.rev.id === run.previewRepo)
        if (
          !main ||
          main.rev.candidate !== data.candidate ||
          combinedDiff(run.repositories) !== data.diff ||
          data.checks.length < run.repositories.filter((r) => r.candidate).length ||
          (data.feature && main.repo.runner?.kind !== 'browser')
        )
          throw rejected()
        await remoteHead(source, project, run, true)
      } else if (data.feature && project.runner?.kind !== 'browser') throw rejected()
      if (
        !incomplete &&
        run.proof?.kind === 'browser' &&
        JSON.stringify(run.feature) !== JSON.stringify(data.feature)
      )
        throw rejected()
      if (
        !incomplete &&
        job.requirements &&
        (!run.repositories || !!data.feature) &&
        !(
          job.requirements[0]?.manual &&
          data.verification?.manual === job.requirements[0].label &&
          !data.feature
        ) &&
        JSON.stringify(job.requirements) !== JSON.stringify(data.feature?.requirements)
      )
        throw rejected()
      if (
        run.rerecord &&
        ((!data.feature && !run.requirements?.[0]?.startup && run.proof?.kind !== 'startup') ||
          data.candidate !== parent?.candidate ||
          data.diff !== parent.diff ||
          data.repaired)
      )
        throw rejected()
      if (run.visualRepair && (!parent || data.repaired || data.candidate === parent.candidate))
        throw rejected()
      if (
        !incomplete &&
        (run.refresh || run.visualRepair) &&
        JSON.stringify(data.feature) !== JSON.stringify(parent?.feature)
      )
        throw rejected()
      const submitted = { ...run, verification: data.verification, agentCapture: data.agentCapture }
      if (
        data.agentCapture &&
        (!run.native ||
          run.repositories ||
          !hasMedia(submitted) ||
          (run.rerecord
            ? JSON.stringify(parent?.agentCapture) !== JSON.stringify(data.agentCapture)
            : data.agentCapture.id === 'capture'
              ? run.parent || data.agentCapture.label !== 'Agent capture'
              : !data.verification?.manual || data.agentCapture.label !== 'Agent scene'))
      )
        throw rejected()
      if (
        data.verification &&
        data.verification.media !== (run.recording ? 'recording' : 'stills')
      ) {
        const absent =
          data.verification.media === 'none' &&
          run.recording?.kind === 'cli' &&
          (run.repositories
            ? pinned(project, run).find((r) => r.rev.id === run.previewRepo)?.repo.runner
            : project.runner)
        if (
          !(incomplete && data.verification.media === 'none') &&
          !(absent && absent.kind === 'cli' && !absent.command.length) &&
          !data.verification.observations.some(
            (o) =>
              o.source === 'Slopworks' &&
              o.label.endsWith(
                data.verification?.media === 'none' ? ' · Screenshot' : ' · Recording',
              ) &&
              (o.before?.status === 'unavailable' || o.after?.status === 'unavailable'),
          )
        )
          throw rejected()
      }
      for (const name of [bundle, ...evidence(submitted)])
        if (
          !(await c.env.MEDIA.head(name === bundle ? bundleKey(run) : evidenceKey(run, name)))?.size
        )
          throw new Error('Missing ' + name)
      if (job.requirements?.[0]?.manual) run.requirements = job.requirements
      else delete run.requirements
      if (data.proposal && !project.agentChecks) throw rejected()
      if (replanned && run.autoEffort) run.autoEffort.replanned = true
      if (incomplete) delete run.feature
      Object.assign(run, data)
      delivered(run, parent)
      if (hasMedia(run)) launch = await prepareVisual(state, c.env.MEDIA, run, sheet)
      remove(state, job)
    } else if (
      step === 'requirements' &&
      job.role === 'build' &&
      run.status === 'building' &&
      !run.target &&
      !run.visualRepair &&
      !run.refresh &&
      (project.runner?.kind === 'browser' || !!run.repositories)
    ) {
      if (run.requirements) throw rejected()
      setAcceptance(run, acceptance.parse(await c.req.json()))
    } else if (step === 'verifying' && job.role === 'build' && run.status === 'building') {
      if (run.target && (run.resume === 'verification' || (run.rerecord && run.requirements)))
        job.handoff = 'ready'
      if (run.requirements) job.requirements = run.requirements
      if (run.target && job.handoff !== 'ready') throw rejected()
      run.status = 'verifying'
    } else if (step === 'published' && job.role === 'publish' && run.status === 'publishing') {
      if ((await remoteHead(source, project, run)) !== run.candidate)
        throw new Error('The approved commit is not the remote branch head.')
      approved(state, project, run)
      remove(state, job)
    } else throw rejected()
    await schedule(c.env, state, save)
    // Start the optional routine only after the verified review is committed.
    // Never replay a launch on a conflicting write or dispatch failure.
    if (launch) {
      const { id, secret } = launch
      let session: string | undefined,
        failed = false
      try {
        const fire =
          source.routine ??
          (state.claudeTrigger &&
            (await savedRoutine(state.claudeTrigger, c.env.SLOPWORKS_CONNECTION_KEY)))
        if (!fire) throw rejected()
        session = await fire(id, secret)
      } catch {
        failed = true
      }
      await retryConflict(async () => {
        const current = await read(c.env.DB)
        const task = current.state.visualTasks.find((t) => t.id === id)
        const record = find(jobRuns(current.state), run.id).sessions?.find((s) => s.task === id)
        if (record && session) record.id = session
        if (failed && task && !task.claimed)
          finishVisual(current.state, task, { status: 'unavailable', reason: 'provider' })
        await current.save()
      }).catch(() => console.warn('Could not update visual review session.'))
    }
    if (step === 'failed' || step === 'verified')
      await Promise.all([clearWorkspace(c.env.MEDIA, job, run), destroyRuntime(c.env, job)])
    return c.json({ ok: true })
  })
  app.get('*', async (c) => {
    if (c.get('user') !== 'owner' || c.req.path.startsWith('/api/')) return c.notFound()
    const url = new URL(c.req.url)
    const home = url.pathname === '/'
    if (home) url.pathname = '/index.html'
    const options = { method: c.req.method, redirect: 'manual' as const }
    let asset = (await c.env.ASSETS.fetch(url.href, options)) as unknown as Response
    // Older deployments can still have Cloudflare's automatic /index.html → / redirect.
    if (home && asset.status === 307)
      asset = (await c.env.ASSETS.fetch(c.req.url, options)) as unknown as Response
    return c.newResponse(asset.body, asset)
  })
  return Object.assign(app, {
    async tick(env: Bindings) {
      if (!(await due(env.DB))) return
      await retryConflict(async () => {
        const { state, save } = await load(env)
        await schedule(env, state, save, false, true)
      })
    },
  })
}
