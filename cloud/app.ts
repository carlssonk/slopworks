import { editTeam } from '../server/team.ts'
import { memberName } from '../src/team.ts'
import { interruptStudio } from '../server/studio-contract.ts'
import {
  available,
  assignmentTarget,
  enableStudio,
  measure,
  prepareStudio,
  ready,
  studioCheckpoint,
  studioReply,
  studioVisualPacket,
} from './studio.ts'
import { updatePreferences } from '../server/preferences.ts'
import { prepareVisual, finishVisual } from './visual.ts'
import { assessVisual, repairDefect } from '../server/visual.ts'
import { checkedChanges, reportSchema } from '../server/repository.ts'
import { savedRoutine, sealTrigger, type Probe } from './routine.ts'
import {
  acceptance,
  featureSchema,
  parseAcceptance,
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
import { busy, queued, viewsFor, type Run, type Project } from '../src/model.ts'
import { connection, settings, suggestionRequest } from '../server/contract.ts'
import {
  configure,
  preview,
  suggestionPacket,
  parseSuggestion,
  suggestionFile,
} from '../server/profile.ts'
import { attach, connected, disconnect, projectLists } from '../server/projects.ts'
import { retryContext, dismiss } from '../server/retry.ts'
import { decision } from '../server/decision.ts'
import { read, type Records } from './database.ts'
import { bundle, evidence, evidenceKey, type Job, type Role } from './protocol.ts'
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
import { enqueue, reserve } from './schedule.ts'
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
  return taskScope(job.stage, editable)
}
function workspaceKey(job: Job, run: Run, stage = job.stage) {
  if (
    job.role === 'build' &&
    run.repository &&
    run.target?.agent === 'Claude Code Cloud' &&
    (stage === 'build' || stage === 'repair')
  )
    return 'handoffs/' + job.id + '/workspace-' + stage + '.tar.gz'
}
// Only clean up after the D1 write commits. Another callback can still win
// a version conflict and need this archive.
async function clearWorkspace(media: R2Bucket, job: Job, run: Run) {
  if (job.role !== 'build' || !run.repository) return
  const keys = [workspaceKey(job, run, 'build'), workspaceKey(job, run, 'repair')].filter(
    (key): key is string => !!key,
  )
  if (keys.length)
    await media
      .delete(keys)
      .catch(() => console.warn('Could not remove temporary repository archive.'))
}
function checkRuntime(project: Project, env: Bindings) {
  const runner = project.runner
  if (runner && runner.kind !== 'cli' && runner.web && !env.SANDBOX)
    throw new Error('App servers require a Cloudflare verifier.')
}
async function destroyRuntime(env: Bindings, job: Job) {
  if (!job.runtime || !env.SANDBOX) return
  await env.SANDBOX.getByName(job.runtime)
    .fetch('https://internal/runtime/stop', { method: 'POST' })
    .catch(() => console.warn('Runtime cleanup deferred to alarm.'))
}
const result = z.strictObject({
  sheet: z.unknown().optional(),
  builderReport: reportSchema.optional(),
  feature: featureSchema.optional(),
  repaired: z.boolean().optional(),
  candidate: z.string().regex(/^[a-f0-9]{40}$/),
  diff: z.string().min(1).max(400000),
  checks: z.array(z.string().max(2500)).min(1).max(40),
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
function probing(test?: Probe) {
  return !!test && ['waiting', 'generating'].includes(test.status) && test.deadline > Date.now()
}
function publicTest(test?: Probe) {
  if (!test) return
  const { id, deadline, session, status, error } = test
  return { id, deadline, session, status, error }
}
function remove(state: Records, job: Job) {
  state.jobs.splice(state.jobs.indexOf(job), 1)
}
function bundleKey(run: Run) {
  return run.saved ? run.saved.source + '/checkpoint-' + run.saved.sha : run.id + '/' + bundle
}
function finishError(state: Records, job: Job, message: string) {
  const run = find(state.runs, job.run)
  updateSession(run, job, 'failed')
  delete run.dismissed
  if (job.studio) {
    const task = run.studio?.assignments.findLast((a) => a.state === 'running')
    if (task) {
      message = (memberName(run, task.role) + ' · ' + task.stage + ' · ' + message).slice(0, 600)
      task.failure = message
    }
    interruptStudio(run)
    if (run.visual?.status === 'pending') run.visual = { status: 'unavailable', reason: 'provider' }
  }
  run.error = message
  if (job.role === 'publish') {
    run.publicationFailures ??= []
    run.publicationFailures.push({ time: Date.now(), error: message })
  }
  // A publish acknowledgement may be lost after Git accepted the push.
  // Never claim success on a timeout. Retrying compares the remote SHA.
  run.status = job.role === 'publish' ? 'review' : 'failed'
  remove(state, job)
}

export function application({ source, authenticate }: Services) {
  const hasRoutine = (state: Records) => !!(source.routine || state.claudeTrigger)
  function checkConnection(state: Records) {
    if (
      (state.target?.machine === 'routine' || state.reviewer?.machine === 'routine') &&
      probing(state.claudeProbe) &&
      state.claudeProbe?.pending
    )
      throw new Error('Wait for the Claude connection test or cancel it first.')
    return hasRoutine(state)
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
      for (const job of expired) {
        const run = find(current.state.runs, job.run)
        // A sandbox can disappear while the personal runner is generating.
        // Reuse only edits accepted before expiry. Rotate the job ID and
        // credential so late callbacks from the old sandbox cannot win.
        if (
          !job.studio &&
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
      await schedule(db, current.state, current.save)
      await Promise.all(
        expired.map((job) => clearWorkspace(env.MEDIA, job, find(current.state.runs, job.run))),
      )
      await Promise.all(
        retries.map(({ job, repo, secret }) => dispatch(db, job, repo, true, secret)),
      )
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
      reviewer: state.reviewer,
      studioAvailable: available(state),
      team: state.team,
      autoVisualRepair: state.autoVisualRepair,
      runs: state.runs.map((run) => {
        const job = state.jobs.find((j) => j.run === run.id && j.role === 'build')
        if (!job || job.studio) return run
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
  app.post('/api/team', async (c) => {
    const { state, save } = await load(c.env)
    state.team = editTeam(state, await c.req.json())
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/settings', async (c) => {
    const { state, save } = await load(c.env)
    const settings = z
      .object({
        timeout: z
          .number()
          .int()
          .min(1)
          .max(source.backend === 'Sandbox' ? 240 : 30),
        target: target.nullable().optional(),
        reviewer: target.nullable().optional(),
        autoVisualRepair: z.boolean().optional(),
        parallel: z.number().int().min(1).max(3).optional(),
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
    state.timeout = settings.timeout
    if (settings.parallel) state.parallel = settings.parallel
    await schedule(c.env.DB, state, save)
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
        if (job.role === 'build' && find(state.runs, job.run).target?.machine === m.id)
          finishError(state, job, 'Personal runner disconnected.')
      }
      for (const run of state.runs) {
        if (run.status === 'queued' && run.target?.machine === m.id) {
          run.status = 'failed'
          run.error = 'Personal runner disconnected.'
        }
      }
      // Leave the selected target unavailable until explicitly replaced.
      // Disconnecting must never silently switch a subscription to API billing.
    } else m.paused = action === 'pause'
    await schedule(c.env.DB, state, save)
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
    if (step === 'connect') {
      if (state.pair?.digest !== token || state.pair.expires <= Date.now()) return denied()
      const info = presence.parse(await c.req.json())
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
      const data = await c.req.json<{ id: string; edits?: unknown }>()
      if (data.id !== probe.id) throw rejected()
      if (step === 'claim' && probe.status === 'waiting') {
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
      const info = presence.parse(await c.req.json())
      if (
        Date.now() - m.seen >= 20000 ||
        m.name !== info.name ||
        m.slots !== info.slots ||
        m.agents.join() !== info.agents.join()
      ) {
        Object.assign(m, info, { seen: Date.now() })
        await save()
        if (hasQueue && !m.paused) {
          const fresh = await load(c.env)
          await schedule(c.env.DB, fresh.state, fresh.save, false)
        }
      }
      const waiting = tasks.filter((j) => j.handoff === 'waiting').map(taskId)
      const active = tasks.filter((j) => j.handoff === 'generating').map(taskId)
      for (const task of reviews) (task.claimed ? active : waiting).push(task.id)
      const draft = state.suggestion
      if (draft?.machine === m.id && draft.deadline > Date.now()) {
        if (draft.status === 'waiting') waiting.push(draft.id)
        if (draft.status === 'generating') active.push(draft.id)
      }
      return c.json({ waiting: m.paused ? [] : waiting, active })
    }
    const data = await c.req.json<{
      id: string
      edits?: unknown
      reason?: string
      workspaceVersion?: number
      report?: unknown
    }>()
    const review =
      visual ?? (m && state.visualTasks.find((t) => t.id === data.id && t.machine === m.id))
    if (review) {
      if (data.id !== review.id || review.deadline <= Date.now()) return denied()
      const run = find(state.runs, review.run)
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
              {
                id: crypto.randomUUID(),
                time: Date.now(),
                project: run.project,
                branch: run.branch,
                base: run.base,
                parent: run.id,
                revision: run.revision + 1,
                recording: run.recording,
                goal: run.goal,
                criteria: run.criteria,
                feedback: run.feedback,
                requirements: run.feature?.requirements,
                provider: run.provider,
                status: 'queued',
                visualRepair: defect,
              },
              checkConnection(state),
            )
          }
        } catch {
          run.visualRepairSkipped = 'Visual repair skipped. Check the branch and agent connection.'
        }
      }
      if (defect && !run.visualRepairSkipped) await schedule(c.env.DB, state, save)
      else await save()
      await c.env.MEDIA.delete(key).catch(() => {})
      return c.json({ ok: true })
    }
    const draft = state.suggestion
    if (m && draft?.machine === m.id && draft.id === data.id && draft.deadline > Date.now()) {
      if (
        step === 'claim' &&
        draft.status === 'waiting' &&
        !m.paused &&
        m.agents.some((a) => a === draft.agent)
      ) {
        const input = await c.env.MEDIA.get('handoffs/' + draft.id + '/input')
        if (!input) throw rejected()
        draft.status = 'generating'
        await save()
        return c.json({ packet: await input.json(), agent: draft.agent, deadline: draft.deadline })
      }
      if (draft.status !== 'generating' || !['complete', 'failed'].includes(step)) throw rejected()
      if (step === 'complete') {
        draft.checks = parseSuggestion(checkedEdits(data.edits, [suggestionFile]))
        draft.status = 'done'
      } else draft.status = 'failed'
      await save()
      return c.json({ ok: true })
    }
    const job = tasks.find((j) => taskId(j) === data.id)
    if (!job) return c.json({ error: 'Inactive job.' }, 409)
    const run = find(state.runs, job.run)
    if (
      job.studio &&
      !run.studio?.assignments.some(
        (a) =>
          a.id === data.id &&
          a.state === 'running' &&
          (!job.studio?.sha || a.input === job.studio.sha),
      )
    )
      throw rejected()
    const workspace = workspaceKey(job, run)
    if (workspace && !claude) return denied()
    if (step === 'workspace' && workspace && job.handoff === 'generating') {
      const archive = await c.env.MEDIA.get(workspace)
      if (!archive) throw rejected()
      c.header('Content-Type', 'application/gzip')
      return c.body(archive.body as unknown as ReadableStream)
    }
    if (step === 'claim' && job.handoff === 'waiting') {
      if (workspace && data.workspaceVersion !== 1) {
        finishError(
          state,
          job,
          'Update the saved Claude task prompt from Agents before using repository access.',
        )
        await schedule(c.env.DB, state, save)
        await clearWorkspace(c.env.MEDIA, job, run)
        return c.json({ error: 'Update the saved Claude task prompt in Agents.' }, 400)
      }
      const target = assignmentTarget(run, job)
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
    if (step === 'complete') {
      const project = connected(state, run.project)
      let edits
      if (job.studio) {
        try {
          if (workspace) {
            edits = {
              edits: checkedChanges(project, data.edits),
              report: reportSchema.parse(data.report),
            }
            studioReply(run, job, project, {})
          } else {
            edits = studioReply(
              run,
              job,
              project,
              checkedEdits(data.edits, scope(job, project.editable)),
            )
          }
        } catch {
          const message = 'Invalid or incomplete Studio response. Check the assignment and retry.'
          finishError(state, job, message)
          await schedule(c.env.DB, state, save)
          await clearWorkspace(c.env.MEDIA, job, run)
          return c.json({ error: message }, 422)
        }
      } else if (job.stage === 'criteria') {
        try {
          edits = checkedEdits(data.edits, [proofFile])
          run.requirements = parseAcceptance(edits[proofFile] ?? '')
        } catch (error) {
          const message =
            error instanceof PlanError
              ? error.message
              : 'Expected acceptance criteria in verification.json.'
          finishError(state, job, message)
          await schedule(c.env.DB, state, save)
          return c.json({ error: message }, 422)
        }
      } else {
        edits = workspace
          ? { edits: checkedChanges(project, data.edits), report: reportSchema.parse(data.report) }
          : checkedEdits(data.edits, scope(job, project.editable))
      }
      job.response = 'handoffs/' + job.id + '/' + crypto.randomUUID()
      await c.env.MEDIA.put(job.response, JSON.stringify(edits))
      job.handoff = 'ready'
      updateSession(run, job, 'complete')
      delete job.routineDigest
    } else if (step === 'failed') {
      const reason = z.enum(['login', 'limit', 'stopped', 'failed']).parse(data.reason)
      if (m && (reason === 'limit' || reason === 'login')) m.paused = true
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
    await schedule(c.env.DB, state, save)
    if (workspace)
      await c.env.MEDIA.delete(workspace).catch(() =>
        console.warn('Could not remove temporary repository archive.'),
      )
    return c.json({ ok: true })
  })
  app.get('/api/projects/repositories', async (c) =>
    c.json({ repositories: await source.repositories() }),
  )
  app.post('/api/projects/inspect', async (c) => {
    const { path } = connection.pick({ path: true }).parse(await c.req.json())
    return c.json(preview(await source.inspect(path)))
  })
  app.post('/api/projects/suggest', async (c) => {
    const { path, profile, base } = suggestionRequest.parse(await c.req.json())
    const scan = await source.inspect(path, profile.entry)
    const { state, save } = await load(c.env)
    if (!state.target || state.target.machine === 'routine')
      throw new Error('Select a paired runner under Agents.')
    const m = machineFor(state, state.target)
    if (
      state.suggestion &&
      state.suggestion.deadline > Date.now() &&
      ['waiting', 'generating'].includes(state.suggestion.status)
    )
      throw new Error('A suggestion is in progress.')
    const id = crypto.randomUUID()
    await c.env.MEDIA.put(
      'handoffs/' + id + '/input',
      JSON.stringify(suggestionPacket(scan, profile, base)),
    )
    state.suggestion = {
      id,
      machine: m.id,
      agent: state.target.agent,
      deadline: Date.now() + 120000,
      status: 'waiting',
    }
    await save()
    return c.json({ id }, 202)
  })
  app.get('/api/projects/suggest/:id', async (c) => {
    const { state } = await read(c.env.DB, true)
    const draft = state.suggestion
    if (
      !draft ||
      draft.id !== c.req.param('id') ||
      draft.status === 'failed' ||
      draft.deadline <= Date.now()
    )
      throw new Error('Suggestion unavailable. Check your runner or edit the draft manually.')
    return c.json({ checks: draft.checks })
  })
  app.post('/api/projects', async (c) => {
    const { path, profile, base } = connection.parse(await c.req.json())
    const p = configure(await source.inspect(path), crypto.randomUUID(), profile, base)
    const { state, save } = await load(c.env)
    checkRuntime(p, c.env)
    attach(state, p)
    await save()
    return c.json(p)
  })
  app.post('/api/projects/:id/disconnect', async (c) => {
    const { state, save } = await load(c.env)
    disconnect(state, c.req.param('id'))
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
    const { profile, base } = settings.parse(await c.req.json())
    const id = c.req.param('id')
    const initial = connected((await read(c.env.DB)).state, id)
    const updated = configure(await source.inspect(initial.path), id, profile, base)
    const { state, save } = await load(c.env)
    const p = connected(state, id)
    if (state.runs.some((r) => r.project === p.id && (busy(r) || r.status === 'review')))
      throw new Error('Resolve the pending review first.')
    checkRuntime(updated, c.env)
    state.projects[state.projects.indexOf(p)] = updated
    await save()
    return c.json(updated)
  })
  async function schedule(
    db: D1Database,
    state: Records,
    save: () => Promise<void>,
    changed = true,
  ) {
    const starts = await reserve(state, source.backend === 'Sandbox')
    if (!changed && !starts.length) return
    await save()
    // Only the writer that won the version check can dispatch a reservation.
    await Promise.all(
      starts.map(({ job, repo, personal, secret }) => dispatch(db, job, repo, personal, secret)),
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
    db: D1Database,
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
        const { state, save } = await read(db)
        const pending = state.jobs.find((j) => j.id === job.id)
        if (!pending || pending.claimed) return
        finishError(state, pending, 'Job dispatch failed. Check runner settings.')
        await schedule(db, state, save)
      }).catch(() => {
        throw new Error('Unable to record dispatch failure. Check Activity.')
      })
    }
  }
  app.post('/api/runs', async (c) => {
    const data = z
      .object({
        project: z.string(),
        mode: z.enum(['solo', 'studio']).optional(),
        goal: z.string().trim().min(1).max(1200),
        criteria: z.string().trim().max(120),
      })
      .parse(await c.req.json())
    const initial = await load(c.env)
    const project = connected(initial.state, data.project)
    const base = await source.head(project)
    return retryConflict(async () => {
      const { state, save } = await read(c.env.DB)
      const p = connected(state, data.project)
      if (
        JSON.stringify(project) !== JSON.stringify(p) ||
        JSON.stringify(initial.state.team) !== JSON.stringify(state.team) ||
        initial.state.autoVisualRepair !== state.autoVisualRepair ||
        JSON.stringify(initial.state.reviewer) !== JSON.stringify(state.reviewer) ||
        JSON.stringify(initial.state.target) !== JSON.stringify(state.target) ||
        initial.state.timeout !== state.timeout
      )
        throw new Error('Settings changed. Review them before starting.')
      if (state.runs.some((r) => r.project === p.id && busy(r)))
        throw new Error('This project already has a job in progress.')
      if (state.runs.some((r) => r.project === p.id && r.status === 'review'))
        throw new Error('Resolve the pending review first.')
      const { mode, ...objective } = data
      const run: Run = {
        ...objective,
        id: crypto.randomUUID(),
        time: Date.now(),
        branch: p.github!.branch,
        base,
        revision: 1,
        provider: 'Cloud agent',
        status: 'building',
        recording: p.runner
          ? { kind: p.runner.kind, seed: p.runner.kind === 'game' ? p.runner.seed : undefined }
          : undefined,
      }
      if (mode === 'studio') enableStudio(state, run)
      enqueue(state, run, checkConnection(state))
      await schedule(c.env.DB, state, save)
      return c.json({ id: run.id, status: run.status }, 202)
    })
  })
  app.get('/api/runs/:id/head', async (c) => {
    const { state } = await read(c.env.DB)
    const run = find(state.runs, c.req.param('id'))
    return c.json({ head: await source.head(connected(state, run.project)) })
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment, edit } = decision.parse(await c.req.json())
    const initial = await load(c.env)
    let first = true
    return retryConflict(async () => {
      const { state, save } = first ? initial : await load(c.env)
      first = false
      if (
        (action === 'redirect' || action === 'rerecord' || action === 'retry') &&
        (JSON.stringify(initial.state.team) !== JSON.stringify(state.team) ||
          initial.state.autoVisualRepair !== state.autoVisualRepair ||
          JSON.stringify(initial.state.reviewer) !== JSON.stringify(state.reviewer) ||
          JSON.stringify(initial.state.target) !== JSON.stringify(state.target) ||
          initial.state.timeout !== state.timeout)
      )
        throw new Error('Settings changed. Review them before continuing.')
      const run = find(state.runs, c.req.param('id'))
      const p = connected(state, run.project)
      const mark = region ?? moment
      if (
        mark &&
        (action !== 'redirect' ||
          !viewsFor(run.recording?.kind).includes(mark.device) ||
          (moment && (!run.recording || region)))
      )
        throw new Error('Invalid feedback selection.')
      const job = state.jobs.find((j) => j.run === run.id)
      if (action === 'dismiss') {
        dismiss(run)
        await save()
        return c.json({ ok: true })
      }
      if (action === 'retry') {
        if (
          !edit &&
          !run.refresh &&
          !run.rerecord &&
          (run.target?.agent !== state.target?.agent ||
            run.target?.machine !== state.target?.machine)
        )
          throw new Error('Builder changed. Use Edit & retry with the current builder.')
        const base = await source.head(p)
        const branch = p.github!.branch
        const context = retryContext(state.runs, run, p, base, branch, edit)
        if (context.saved && !(await c.env.MEDIA.head(bundleKey(run))))
          throw new Error('Saved candidate expired. Use Edit & retry to rebuild.')
        const next: Run = {
          ...context,
          id: crypto.randomUUID(),
          time: Date.now(),
          project: p.id,
          branch,
          base,
          provider: run.provider,
          revision: run.revision,
          status: 'queued',
          recording: p.runner
            ? { kind: p.runner.kind, seed: p.runner.kind === 'game' ? p.runner.seed : undefined }
            : undefined,
        }
        if (run.studio) enableStudio(state, next, edit ? undefined : run)
        enqueue(state, next, next.refresh && !next.studio ? false : checkConnection(state))
        await schedule(c.env.DB, state, save)
        return c.json({ id: next.id, status: next.status }, 202)
      }
      if (action === 'cancel') {
        if (run.studio && run.status !== 'publishQueued' && job?.role !== 'publish') {
          interruptStudio(run)
          if (run.visual?.status === 'pending')
            run.visual = { status: 'unavailable', reason: 'provider' }
        }
        if (queued(run)) run.status = run.status === 'publishQueued' ? 'review' : 'cancelled'
        else {
          if (!job || job.role !== 'build') throw rejected()
          run.status = 'cancelled'
          updateSession(run, job, 'stopped')
          remove(state, job)
        }
        await schedule(c.env.DB, state, save)
        if (job)
          await Promise.all([clearWorkspace(c.env.MEDIA, job, run), destroyRuntime(c.env, job)])
      } else {
        if (
          state.runs.some((other) => other.project === p.id && busy(other)) ||
          run.status !== 'review' ||
          !run.candidate ||
          !run.checks?.length
        )
          throw rejected()
        if (action === 'approve') {
          if (
            run.studio &&
            (run.studio.reviewedSha !== run.candidate ||
              !run.studio.review ||
              run.studio.review.verdict === 'incomplete' ||
              (run.reviewer && run.visual?.status !== 'complete'))
          )
            throw rejected()
          delete run.autoVisualRepair
          if (run.error && !run.publicationFailures?.length)
            run.publicationFailures = [{ time: run.time, error: run.error }]
          delete run.dismissed
          const sha = await source.head(p)
          if (sha === run.candidate) {
            run.status = 'approved'
            delete run.error
            await save()
          } else {
            if (sha !== run.base)
              throw new Error('Branch changed. Open Approve again to update this review.')
            run.status = 'publishQueued'
            delete run.error
            await schedule(c.env.DB, state, save)
          }
        } else if (action !== 'refresh' && action !== 'rerecord' && !reason)
          throw new Error('A reason is required.')
        else if (action === 'reject') {
          run.status = 'rejected'
          run.reason = reason
          await save()
        } else {
          const refresh = action === 'refresh'
          const rerecord = action === 'rerecord'
          if (rerecord && (p.runner?.kind !== 'browser' || !run.checks?.length || !run.candidate))
            throw rejected()
          const base = await source.head(p)
          if (refresh && (base === run.base || base === run.candidate))
            throw new Error('No branch update is available for this review.')
          if (!refresh && base !== run.base)
            throw new Error('Branch changed. Open Approve to update this review.')
          const { branch, criteria, project, goal, provider, recording } = run
          const next: Run = {
            branch,
            base,
            criteria,
            project,
            goal,
            provider,
            recording,
            id: crypto.randomUUID(),
            time: Date.now(),
            status: 'building',
            parent: run.id,
            revision: run.revision + 1,
            region,
            moment,
            refresh,
            rerecord,
            feedback: rerecord ? run.feedback : refresh ? undefined : reason,
          }
          if (run.studio) enableStudio(state, next, refresh || rerecord ? run : undefined)
          enqueue(state, next, next.refresh && !next.studio ? false : checkConnection(state))
          await schedule(c.env.DB, state, save)
        }
      }
      return c.json({ ok: true })
    })
  })
  app.get('/api/media/:id/:file', async (c) => {
    const { id, file } = c.req.param()
    const data = await c.env.DB.prepare('SELECT value FROM records WHERE key=?')
      .bind('run:' + id)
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
    const run = find(state.runs, job.run)
    const project = connected(state, run.project)
    const parent = run.parent ? find(state.runs, run.parent) : undefined
    const method = c.req.method
    if (step === 'claim' && method === 'POST') {
      if (job.claimed) throw rejected()
      job.claimed = true
      if (job.role === 'build')
        job.deadline = Math.min(job.deadline, Date.now() + (job.timeout ?? state.timeout) * 60000)
      await save()
      return c.json({ job, run, project, parent })
    }
    if (!job.claimed) throw rejected()
    if (method === 'GET' && step === 'active') return c.json({ ok: true })
    if (job.studio && step === 'measure' && method === 'POST') {
      measure(run, job, project, await c.req.json())
      await save()
      return c.json({ ok: true })
    }
    if (step.startsWith('runtime-')) {
      const sandbox = c.env.SANDBOX
      const runner = project.runner
      if (
        !sandbox ||
        !job.digest ||
        job.role !== 'build' ||
        run.status !== 'verifying' ||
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
      if (method === 'PUT' && (step === 'workspace-build' || step === 'workspace-repair')) {
        const stage = step === 'workspace-build' ? 'build' : 'repair'
        const key = workspaceKey(job, run, stage)
        if (
          !key ||
          !project.repository ||
          run.rerecord ||
          (job.verificationRetry && stage === 'build') ||
          (stage === 'build'
            ? run.status !== 'building' || job.stage === 'build'
            : run.status !== 'verifying' || job.repaired)
        )
          throw rejected()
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
      if (method === 'POST' && step === 'prepare') {
        const { stage, requirements, prompt, image, input, sheet } = z
          .strictObject({
            stage: z
              .enum(['criteria', 'build', 'plan', 'repair', 'brief', 'review', 'visual'])
              .default('build'),
            input: z
              .string()
              .regex(/^[a-f0-9]{40}$/)
              .optional(),
            sheet: z.unknown().optional(),
            requirements: acceptance.optional(),
            prompt: z
              .string()
              .min(1)
              .max(job.studio ? 600000 : 200000),
            image: z.string().max(12000000).optional(),
          })
          .parse(await c.req.json())
        if (run.visualRepair && stage !== 'build') throw rejected()
        if (job.verificationRetry && stage === 'build' && run.status === 'building')
          return c.json({ ok: true })
        const browser = project.runner?.kind === 'browser'
        if (job.handoff && job.handoff !== 'ready') throw rejected()
        // Each reply is scoped to one stage. Rotate IDs before dispatching
        // another prompt so a late reply cannot satisfy the next request.
        if (job.studio) {
          if (
            stage === 'criteria' ||
            (image && stage !== 'build' && stage !== 'repair') ||
            (sheet && stage !== 'visual')
          )
            throw rejected()
          const assignment = prepareStudio(run, job, stage, input, parent, sheet)
          job.task = assignment.id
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
          } else {
            if ((job.plans ?? 0) >= 2) throw rejected()
            job.plans = (job.plans ?? 0) + 1
          }
        }
        if (job.handoff && !job.studio) job.task = crypto.randomUUID()
        delete job.response
        delete job.routineDigest
        job.stage = stage
        const archive = workspaceKey(job, run)
        if (archive && (!project.repository || !(await c.env.MEDIA.head(archive)))) throw rejected()
        await c.env.MEDIA.put(
          'handoffs/' + taskId(job) + '/input',
          JSON.stringify(
            stage === 'visual'
              ? studioVisualPacket(run, sheet)
              : archive
                ? { prompt, image, workspace: true }
                : { prompt, image, editable: scope(job, project.editable) },
          ),
        )
        job.handoff = 'waiting'
        const callback = run.target.machine === 'routine' ? randomToken() : undefined
        const task = taskId(job)
        if (callback) {
          job.routineDigest = await digest(callback)
          run.sessions ??= []
          run.sessions.push({ task, stage, status: 'waiting' })
        }
        await save()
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
              finishError(next.state, active, (e as Error).message)
              await schedule(c.env.DB, next.state, next.save)
              await clearWorkspace(c.env.MEDIA, active, run)
            })
            throw rejected()
          }
          if (!session) return c.json({ ok: true, task })
          await retryConflict(async () => {
            const next = await read(c.env.DB)
            const item = next.state.runs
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
      if (method === 'GET' && step === (job.studio ? 'edits-' + job.task : 'edits')) {
        if (!job.response) return c.body(null, 204)
        const output = await c.env.MEDIA.get(job.response)
        if (!output) throw rejected()
        if (workspaceKey(job, run)) {
          const { edits, report } = await output.json<{ edits: unknown; report: unknown }>()
          return c.json({
            edits: checkedChanges(project, edits),
            report: reportSchema.parse(report),
          })
        }
        return c.json(checkedEdits(await output.json(), scope(job, project.editable)))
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
      if (!sourceRun || (step !== bundle && !(job.role === 'build' && step === selected)))
        throw rejected()
      const file = await c.env.MEDIA.get(
        step === bundle ? bundleKey(sourceRun) : evidenceKey(sourceRun, step),
      )
      if (!file) return c.notFound()
      return c.body(file.body as unknown as ReadableStream)
    }
    const required = [bundle, ...evidence(run)]
    const checkpoint = /^checkpoint-([0-9a-f]{40})$/.exec(step)?.[1]
    if (method === 'PUT' && job.role === 'build' && (required.includes(step) || checkpoint)) {
      if (
        checkpoint &&
        (run.status !== 'verifying' ||
          (!job.studio && (run.refresh || run.rerecord || run.resume === 'verification')) ||
          checkpoint === run.base ||
          (run.target && job.handoff !== 'ready'))
      )
        throw rejected()
      const size = Number(c.req.header('content-length'))
      if (!Number.isSafeInteger(size) || size <= 0 || size > 64 * 1024 * 1024 || !c.req.raw.body)
        throw new Error('Artifact must be 1 byte to 64 MiB.')
      if (job.studio) {
        if (checkpoint) studioCheckpoint(run, job, checkpoint, parent)
        else if (
          step === bundle ||
          !job.studio.sha ||
          run.studio?.reviewedSha !== job.studio.sha ||
          job.studio.failure ||
          job.handoff !== 'ready' ||
          (run.reviewer && run.visual?.status !== 'complete')
        )
          throw rejected()
      }
      const saved = await c.env.MEDIA.put(
        checkpoint ? run.id + '/' + step : evidenceKey(run, step),
        c.req.raw.body as unknown as Parameters<R2Bucket['put']>[1],
        { onlyIf: { etagDoesNotMatch: '*' } },
      )
      if (!saved && !checkpoint) throw new Error('Evidence already uploaded.')
      if (checkpoint) {
        // Immutable per candidate. A concurrent D1 writer may have won after
        // the R2 upload. A repeat can attach the same object without replacing it.
        if (run.repository && (!job.studio || workspaceKey(job, run))) {
          const output = job.response && (await c.env.MEDIA.get(job.response))
          if (!output || !workspaceKey(job, run)) throw rejected()
          run.builderReport = reportSchema.parse((await output.json<{ report: unknown }>()).report)
        }
        run.saved = { source: run.id, sha: checkpoint }
        if (!job.studio) run.repaired = job.repaired
        await save()
      }
      return c.json({ ok: true })
    }
    if (method !== 'POST') throw rejected()
    let launch: Awaited<ReturnType<typeof prepareVisual>>
    if (step === 'failed') {
      const { error } = z.object({ error: z.string().max(600) }).parse(await c.req.json())
      finishError(state, job, error)
    } else if (step === 'verified' && job.role === 'build' && run.status === 'verifying') {
      if (job.runtime) throw rejected()
      const { sheet, ...data } = result.parse(await c.req.json())
      if (job.studio) ready(run, job, data)
      if (!!data.builderReport !== !!(run.repository && !run.refresh && !run.rerecord))
        throw rejected()
      if (run.saved && data.candidate !== run.saved.sha) throw rejected()
      if (data.candidate === run.base || (run.target && job.handoff !== 'ready')) throw rejected()
      if (data.feature && project.runner?.kind !== 'browser') throw rejected()
      if (
        job.requirements &&
        JSON.stringify(job.requirements) !== JSON.stringify(data.feature?.requirements)
      )
        throw rejected()
      if (
        run.rerecord &&
        (!data.feature ||
          data.candidate !== parent?.candidate ||
          data.diff !== parent.diff ||
          (data.repaired && !run.studio))
      )
        throw rejected()
      if (run.visualRepair && (!parent || data.repaired || data.candidate === parent.candidate))
        throw rejected()
      if (
        (run.refresh || run.visualRepair) &&
        JSON.stringify(data.feature) !== JSON.stringify(parent?.feature)
      )
        throw rejected()
      for (const name of required)
        if (
          !(await c.env.MEDIA.head(name === bundle ? bundleKey(run) : evidenceKey(run, name)))?.size
        )
          throw new Error('Missing ' + name)
      if (parent) parent.status = 'revised'
      delete run.requirements
      Object.assign(run, data, { status: 'review' })
      if (!job.studio) launch = await prepareVisual(state, c.env.MEDIA, run, sheet)
      remove(state, job)
    } else if (
      step === 'requirements' &&
      job.role === 'build' &&
      run.status === 'building' &&
      !run.target &&
      !run.visualRepair &&
      !run.refresh &&
      project.runner?.kind === 'browser'
    ) {
      run.requirements = acceptance.parse(await c.req.json())
    } else if (step === 'verifying' && job.role === 'build' && run.status === 'building') {
      if (
        job.studio &&
        (!run.studio?.brief ||
          (!run.refresh && !run.rerecord && run.resume !== 'verification' && job.stage !== 'build'))
      )
        throw rejected()
      if (
        run.target &&
        (run.resume === 'verification' ||
          (run.rerecord && run.requirements) ||
          (job.studio && run.refresh))
      )
        job.handoff = 'ready'
      if (run.requirements) job.requirements = run.requirements
      if (run.target && job.handoff !== 'ready') throw rejected()
      run.status = 'verifying'
    } else if (step === 'published' && job.role === 'publish' && run.status === 'publishing') {
      if ((await source.head(project)) !== run.candidate)
        throw new Error('The approved commit is not the remote branch head.')
      run.status = 'approved'
      remove(state, job)
    } else throw rejected()
    await schedule(c.env.DB, state, save)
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
        const record = find(current.state.runs, run.id).sessions?.find((s) => s.task === id)
        if (record && session) record.id = session
        if (failed && task && !task.claimed)
          finishVisual(current.state, task, { status: 'unavailable', reason: 'provider' })
        await current.save()
      }).catch(() => console.warn('Could not update visual review session.'))
    }
    if (step === 'failed')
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
  return app
}
