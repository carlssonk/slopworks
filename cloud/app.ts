import { Hono } from 'hono'
import { z } from 'zod'
import type { D1Database, R2Bucket, Fetcher } from '@cloudflare/workers-types'
import { busy, viewsFor, type Run } from '../src/model.ts'
import { decision } from '../server/decision.ts'
import { read, type Records } from './database.ts'
import { bundle, evidence, type Job, type Role } from './protocol.ts'
import type { Source } from './github.ts'

export type Bindings = { DB: D1Database; MEDIA: R2Bucket; ASSETS: Fetcher }
type User = 'owner' | Role
type Services = { source: Source; authenticate(req: Request): Promise<User | undefined> }
const result = z.strictObject({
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
function finishError(state: Records, message: string) {
  const job = state.job!
  const run = find(state.runs, job.run)
  run.error = message
  // A publish acknowledgement may be lost after Git accepted the push.
  // Never claim success on a timeout. Retrying compares the remote SHA.
  run.status = job.role === 'publish' ? 'review' : 'failed'
  delete state.job
}

export function application({ source, authenticate }: Services) {
  const app = new Hono<{ Bindings: Bindings; Variables: { user: User } }>()
  app.onError((e, c) =>
    c.json(
      {
        error:
          e instanceof z.ZodError
            ? 'Invalid project or request. Check the fields and project contract.'
            : e.message.slice(0, 600),
      },
      400,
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
  async function load(db: D1Database) {
    const current = await read(db)
    if (current.state.job && current.state.job.deadline <= Date.now()) {
      finishError(current.state, 'Job expired. Check the runner logs before retrying.')
      await current.save()
      return read(db)
    }
    return current
  }
  app.get('/api/state', async (c) => {
    if (c.req.header('if-none-match')) {
      const current = await c.env.DB.prepare(
        "SELECT max(version) AS version, (SELECT json_extract(value,'$.deadline') FROM records WHERE key='job') AS deadline FROM versions",
      ).first<{ version: number; deadline: number | null }>()
      if (
        current &&
        (!current.deadline || current.deadline > Date.now()) &&
        c.req.header('if-none-match') === '"' + current.version + '"'
      )
        return c.body(null, 304)
    }
    const { state, version } = await load(c.env.DB)
    c.header('ETag', '"' + version + '"')
    return c.json({
      projects: state.projects,
      runs: state.runs,
      timeout: state.timeout,
      cloud: true,
      agent: 'Cloud agent',
    })
  })
  app.post('/api/settings', async (c) => {
    const { state, save } = await load(c.env.DB)
    state.timeout = z
      .object({ timeout: z.number().int().min(1).max(30) })
      .parse(await c.req.json()).timeout
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/projects', async (c) => {
    const { path } = z.object({ path: z.string().trim().min(1).max(160) }).parse(await c.req.json())
    const { state, save } = await load(c.env.DB)
    if (state.projects.some((p) => p.path.toLowerCase() === path.toLowerCase()))
      throw new Error('Already connected.')
    const p = await source.project(path, crypto.randomUUID())
    state.projects.push(p)
    await save()
    return c.json(p)
  })
  app.post('/api/projects/:id/reload', async (c) => {
    const { state, save } = await load(c.env.DB)
    const p = find(state.projects, c.req.param('id'))
    if (state.runs.some((r) => r.project === p.id && (busy(r) || r.status === 'review')))
      throw new Error('Resolve the pending review first.')
    const updated = await source.project(p.path, p.id)
    state.projects[state.projects.indexOf(p)] = updated
    await save()
    return c.json(updated)
  })
  async function queue(
    db: D1Database,
    current: Awaited<ReturnType<typeof read>>,
    run: Run,
    role: Role,
  ) {
    const { state, save } = current
    if (state.job) throw new Error('The cloud runner is busy.')
    const job: Job = {
      id: crypto.randomUUID(),
      run: run.id,
      role,
      claimed: false,
      deadline: Date.now() + 60000 * (role === 'build' ? state.timeout + 5 : 10),
    }
    state.job = job
    await save()
    try {
      await source.dispatch(job)
    } catch (e) {
      const next = await read(db)
      if (next.state.job?.id === job.id && !next.state.job.claimed) {
        finishError(next.state, 'Job dispatch failed. Check GitHub Actions settings.')
        await next.save()
        throw e
      }
    }
  }
  app.post('/api/runs', async (c) => {
    const data = z
      .object({
        project: z.string(),
        goal: z.string().trim().min(1).max(1200),
        criteria: z.string().trim().max(120),
      })
      .parse(await c.req.json())
    const current = await load(c.env.DB)
    const { state } = current
    const p = find(state.projects, data.project)
    if (state.runs.some((r) => r.project === p.id && r.status === 'review'))
      throw new Error('Resolve the pending review first.')
    const run: Run = {
      ...data,
      id: crypto.randomUUID(),
      time: Date.now(),
      branch: p.github!.branch,
      base: await source.head(p),
      revision: 1,
      provider: 'Cloud agent',
      status: 'building',
      recording: p.runner
        ? { kind: p.runner.kind, seed: p.runner.kind === 'game' ? p.runner.seed : undefined }
        : undefined,
    }
    state.runs.unshift(run)
    await queue(c.env.DB, current, run, 'build')
    return c.json({ id: run.id }, 202)
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment } = decision.parse(await c.req.json())
    const current = await load(c.env.DB)
    const { state, save } = current
    const run = find(state.runs, c.req.param('id'))
    const p = find(state.projects, run.project)
    const mark = region ?? moment
    if (
      mark &&
      (action !== 'redirect' ||
        !viewsFor(run.recording?.kind).includes(mark.device) ||
        (moment && (!run.recording || region)))
    )
      throw new Error('Invalid feedback selection.')
    if (action === 'cancel') {
      if (state.job?.run !== run.id || state.job.role !== 'build') throw rejected()
      run.status = 'cancelled'
      delete state.job
      await save()
    } else {
      if (state.job || run.status !== 'review' || !run.candidate || !run.checks?.length)
        throw rejected()
      if (action === 'approve') {
        const sha = await source.head(p)
        if (sha === run.candidate) {
          run.status = 'approved'
          delete run.error
          await save()
        } else {
          if (sha !== run.base)
            throw new Error('Branch changed. Reject this stale review and start again.')
          run.status = 'publishing'
          delete run.error
          await queue(c.env.DB, current, run, 'publish')
        }
      } else if (!reason) throw new Error('A reason is required.')
      else if (action === 'reject') {
        run.status = 'rejected'
        run.reason = reason
        await save()
      } else {
        if ((await source.head(p)) !== run.base) throw new Error('Branch changed. Start again.')
        const { branch, base, criteria, project, goal, provider, recording } = run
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
          feedback: reason,
        }
        state.runs.unshift(next)
        await queue(c.env.DB, current, next, 'build')
      }
    }
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', async (c) => {
    const { id, file } = c.req.param()
    const data = await c.env.DB.prepare('SELECT value FROM records WHERE key=?')
      .bind('run:' + id)
      .first<string>('value')
    if (!data) return c.notFound()
    const run: Run = JSON.parse(data)
    if (!run.checks?.length || !evidence(run).includes(file)) return c.notFound()
    const key = id + '/' + file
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
    const { state, save } = await load(c.env.DB)
    const job = state.job
    if (!job || job.id !== id || job.role !== c.get('user'))
      return c.json({ error: 'Inactive job.' }, 409)
    const run = find(state.runs, job.run)
    const project = find(state.projects, run.project)
    const parent = run.parent ? find(state.runs, run.parent) : undefined
    const method = c.req.method
    if (step === 'claim' && method === 'POST') {
      if (job.claimed) throw rejected()
      job.claimed = true
      if (job.role === 'build')
        job.deadline = Math.min(job.deadline, Date.now() + state.timeout * 60000)
      await save()
      return c.json({ job, run, project, parent })
    }
    if (!job.claimed) throw rejected()
    if (method === 'GET' && step === 'active') return c.json({ ok: true })
    if (method === 'GET') {
      const sourceRun = job.role === 'publish' ? run : parent
      const mark = run.moment ?? run.region
      const selected = mark && mark.device + '-after.' + (run.moment ? 'webm' : 'png')
      if (!sourceRun || (step !== bundle && !(job.role === 'build' && step === selected)))
        throw rejected()
      const file = await c.env.MEDIA.get(sourceRun.id + '/' + step)
      if (!file) return c.notFound()
      return c.body(file.body as unknown as ReadableStream)
    }
    const required = [bundle, ...evidence(run)]
    if (method === 'PUT' && job.role === 'build' && required.includes(step)) {
      const size = Number(c.req.header('content-length'))
      if (!Number.isSafeInteger(size) || size <= 0 || size > 64 * 1024 * 1024 || !c.req.raw.body)
        throw new Error('Artifact must be 1 byte to 64 MiB.')
      const saved = await c.env.MEDIA.put(
        run.id + '/' + step,
        c.req.raw.body as unknown as Parameters<R2Bucket['put']>[1],
        { onlyIf: { etagDoesNotMatch: '*' } },
      )
      if (!saved) throw new Error('Evidence already uploaded.')
      return c.json({ ok: true })
    }
    if (method !== 'POST') throw rejected()
    if (step === 'failed') {
      const { error } = z.object({ error: z.string().max(600) }).parse(await c.req.json())
      finishError(state, error)
    } else if (step === 'verified' && job.role === 'build' && run.status === 'verifying') {
      const data = result.parse(await c.req.json())
      if (data.candidate === run.base) throw rejected()
      for (const name of required)
        if (!(await c.env.MEDIA.head(run.id + '/' + name))?.size) throw new Error('Missing ' + name)
      if (parent) parent.status = 'revised'
      Object.assign(run, data, { status: 'review' })
      delete state.job
    } else if (step === 'verifying' && job.role === 'build' && run.status === 'building') {
      run.status = 'verifying'
    } else if (step === 'published' && job.role === 'publish' && run.status === 'publishing') {
      if ((await source.head(project)) !== run.candidate)
        throw new Error('The approved commit is not the remote branch head.')
      run.status = 'approved'
      delete state.job
    } else throw rejected()
    await save()
    return c.json({ ok: true })
  })
  app.get('*', async (c) => {
    if (c.req.path.startsWith('/api/')) return c.notFound()
    const asset = (await c.env.ASSETS.fetch(c.req.url, {
      method: c.req.method,
    })) as unknown as Response
    return c.newResponse(asset.body, asset)
  })
  return app
}
