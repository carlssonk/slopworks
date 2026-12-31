import { Hono } from 'hono'
import { z } from 'zod'
import type {
  D1Database,
  DurableObjectNamespace,
  R2Bucket,
  Fetcher,
} from '@cloudflare/workers-types'
import { verification } from '../server/evidence-schema.ts'
import { busy, repoNames, type Run, type Project } from '../src/model.ts'
import { membership, modify, retainLinks, pinned, combinedDiff } from '../server/links.ts'
import { connection, inspection, settings } from '../server/contract.ts'
import { configure, preview } from '../server/profile.ts'
import { decision } from '../server/decision.ts'
import {
  submission,
  decide,
  startReview,
  lookup,
  deliver,
  fail,
  sources,
  errorText,
  recording,
} from '../server/reviews.ts'
import { connected, attach, disconnect, projectLists } from '../server/projects.ts'
import { keepRegressions, rememberCheck, regression } from '../server/proof.ts'
import { destroyRuntime, runtimeStep } from './runtime-step.ts'
import { read, due, type Records } from './database.ts'
import { held, acknowledge } from './hold.ts'
import { digest, randomToken, authorizedJob, rejected } from './jobs.ts'
import { remoteHead, remoteStatus } from './links.ts'
import { bundle, evidence, evidenceKey, type Role, type Job } from './protocol.ts'
import type { Source } from './github.ts'

export type Bindings = {
  DEPLOY_ID?: string
  SANDBOX?: DurableObjectNamespace
  DB: D1Database
  MEDIA: R2Bucket
  ASSETS: Fetcher
}
type User = 'owner' | 'sandbox' | Role
export type AppEnv = { Bindings: Bindings; Variables: { user: User } }
type Services = { source: Source; authenticate(req: Request): Promise<User | undefined> }

function remove(state: Records, job: Job) {
  state.jobs = state.jobs.filter((j) => j.id !== job.id)
}
function failure(state: Records, job: Job, message: string) {
  remove(state, job)
  if (job.test) {
    const t = state.tests.find((t) => t.id === job.run)
    if (t) t.error = message
  } else {
    const r = lookup(state, job.run)
    if (job.role === 'publish') {
      r.status = 'review'
      r.error = message
      delete r.saveRegression
    } else fail(r, message)
  }
}
async function load(env: Bindings) {
  const current = await read(env.DB)
  const { state, save } = current
  const expired = state.jobs.filter((j) => j.deadline <= Date.now())
  state.tests = state.tests.filter((t) => t.expires > Date.now())
  if (expired.length) {
    for (const job of expired)
      failure(state, job, 'Verification or release timed out. Check the branch and retry.')
    await save()
    await Promise.all(expired.map((job) => destroyRuntime(env, job)))
    return read(env.DB)
  }
  return current
}

const checks = z.array(z.string().max(2500)).min(1).max(500)
const diff = z.string().min(1).max(400000)
const commitCount = z.number().int().min(1).max(100)
const result = z.strictObject({
  commitCount,
  diff,
  checks,
  verification,
  preview: z.string().optional(),
  changes: z.array(z.strictObject({ id: z.string(), diff, checks, commitCount })).optional(),
})
export function application({ source, authenticate }: Services) {
  const app = new Hono<AppEnv>()
  app.onError((e, c) =>
    c.json(
      {
        error: errorText(e),
      },
      e.message === 'Review changed. Refresh and retry.' ? 409 : 400,
    ),
  )
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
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

  async function dispatch(
    env: Bindings,
    current: Awaited<ReturnType<typeof read>>,
    p: Project,
    run: Run,
    role: Role,
    test = false,
  ) {
    const { state, save } = current
    if (role === 'build' && !test && (held(state.hold) || state.jobs.length >= 4)) {
      run.status = 'queued'
      await save()
      return
    }
    if (held(state.hold)) throw Error('Deployment in progress. Try again shortly.')
    if (state.jobs.length >= 4) throw Error('All verification slots are busy. Try again shortly.')
    const secret = env.SANDBOX ? randomToken() : undefined
    const job: Job = {
      id: crypto.randomUUID(),
      role,
      run: run.id,
      claimed: false,
      digest: secret ? await digest(secret) : undefined,
      deadline: Date.now() + (Math.min(30, state.timeout) + 5) * 60000,
      test: test ? { project: p, run } : undefined,
      repositories: run.repositories
        ? pinned(p, run).map(({ repo, rev }) => ({
            path: repo.path,
            write: role === 'publish' && !!rev.candidate,
          }))
        : undefined,
    }
    run.status = role === 'publish' ? 'publishing' : 'verifying'
    state.jobs.push(job)
    await save()
    try {
      await source.dispatch(job, p.path, secret)
    } catch (e) {
      const latest = await read(env.DB)
      const pending = latest.state.jobs.find((j) => j.id === job.id)
      if (!pending || pending.claimed) return
      failure(latest.state, pending, errorText(e))
      await latest.save()
      throw e
    }
  }
  app.get('/api/state', async (c) => {
    const tag = c.req.header('if-none-match')
    if (tag && !(await due(c.env.DB))) {
      const version = await c.env.DB.prepare(
        'SELECT max(version) AS version FROM versions',
      ).first<number>('version')
      if (tag === '"reviews-' + version + '"') return c.body(null, 304)
    }
    const { state, version } = await load(c.env)
    if (!held(state.hold)) c.header('ETag', '"reviews-' + version + '"')
    return c.json({
      cloud: true,
      backend: source.backend,
      githubApp: source.githubApp,
      ...projectLists(state),
      timeout: state.timeout,
      runs: state.runs,
      updating: held(state.hold) ? state.hold?.until : undefined,
    })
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
    const next = modify(state, id, input, false, fresh)
    await save()
    return c.json(next)
  })
  app.post('/api/projects/:id/disconnect', async (c) => {
    const { state, save } = await load(c.env)
    disconnect(state, c.req.param('id'))
    await save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/settings', async (c) => {
    const { profile, base, keep } = settings
      .extend({ keep: z.array(z.uuid()).max(8).optional() })
      .parse(await c.req.json())
    const { state, save } = await load(c.env)
    const p = connected(state, c.req.param('id'))
    if (state.runs.some((r) => r.project === p.id && busy(r)))
      throw Error('Wait for verification to finish.')
    const next = retainLinks(p, configure(await source.inspect(p.path), p.id, profile, base))
    keepRegressions(next, p, keep)
    state.projects[state.projects.indexOf(p)] = next
    await save()
    return c.json(next)
  })
  app.get('/api/projects/:id/branches', async (c) => {
    const { state } = await load(c.env)
    const p = connected(state, c.req.param('id'))
    return c.json(
      await Promise.all(
        repoNames(p).map(async (repo) => ({
          id: repo.id,
          branch: repo.github!.branch,
          base: await source.head(repo),
          branches: repo.readOnly ? [] : await source.branches(repo),
        })),
      ),
    )
  })
  app.post('/api/projects/test', async (c) => {
    const { path, profile, base, keep } = connection
      .required()
      .extend({ keep: z.array(z.uuid()).max(8).optional() })
      .parse(await c.req.json())
    const p = configure(await source.inspect(path), crypto.randomUUID(), profile, base)
    const current = await load(c.env)
    keepRegressions(
      p,
      current.state.projects.find((r) => r.path === p.path && !r.disconnected),
      keep,
    )
    const run: Run = {
      id: crypto.randomUUID(),
      project: p.id,
      base,
      branch: p.github!.branch,
      provider: 'Git',
      time: Date.now(),
      revision: 1,
      status: 'verifying',
      goal: 'Test setup',
      criteria: '',
    }
    current.state.tests.push({ id: run.id, expires: Date.now() + 45 * 60000 })
    await dispatch(c.env, current, p, run, 'build', true)
    return c.json({ ticket: run.id })
  })
  app.post('/api/inspections/:id', async (c) => {
    const { state, save } = await load(c.env)
    const id = c.req.param('id')
    const result = state.tests.find((t) => t.id === id)
    if (!result) throw rejected()
    if ((await c.req.json<{ cancel?: boolean }>()).cancel) {
      const job = state.jobs.find((j) => j.test && j.run === id)
      if (job) {
        remove(state, job)
        await save()
        await destroyRuntime(c.env, job)
      }
      return c.json({ ok: true })
    }
    if (result.error) throw Error(result.error)
    return c.json(result.checks ? { checks: result.checks } : { ticket: id })
  })
  app.post('/api/reviews', async (c) => {
    const input = submission.parse(await c.req.json())
    const current = await load(c.env)
    const p = connected(current.state, input.project)
    const pins = await Promise.all(
      sources(p, input).map(async (row) => ({
        branch: row.repo.github!.branch,
        base: await source.head(row.repo),
        candidate: row.source ? await source.resolve(row.repo, row.source) : undefined,
      })),
    )
    const { run, created } = startReview(current.state, input, pins)
    if (created) await dispatch(c.env, current, p, run, 'build')
    return c.json({ id: run.id }, 202)
  })
  app.get('/api/runs/:id/head', async (c) => {
    const { state } = await load(c.env)
    const r = lookup(state, c.req.param('id'))
    const p = connected(state, r.project)
    return c.json(
      r.repositories ? await remoteStatus(source, p, r) : { head: await source.head(p) },
    )
  })
  app.post('/api/runs/:id', async (c) => {
    const current = await load(c.env)
    const { state, save } = current
    const input = decision.parse(await c.req.json())
    const r = lookup(state, c.req.param('id'))
    const p = connected(state, r.project)
    if (input.action === 'cancel') {
      const job = state.jobs.find((j) => j.run === r.id && j.role === 'build')
      if (!job && (r.status !== 'queued' || !r.imported)) throw rejected()
      if (job) remove(state, job)
      r.status = 'cancelled'
      await save()
      if (job) await destroyRuntime(c.env, job)
    } else {
      decide(state, r, input)
      if (input.action === 'approve') {
        const head = await remoteHead(source, p, r)
        if (head !== r.base && head !== r.candidate)
          throw Error('The branch moved. Rebase and review again.')
        if (input.saveCheck) r.saveRegression = regression(p, r)
        delete r.error
        await dispatch(c.env, current, p, r, 'publish')
      } else await save()
    }
    return c.json({ ok: true })
  })

  app.all('/jobs/:id/:step', async (c) => {
    const { id, step } = c.req.param()
    const { state, save } = await read(c.env.DB)
    const job = state.jobs.find((j) => j.id === id)
    if (
      !job ||
      job.deadline <= Date.now() ||
      !(await authorizedJob(job, c.get('user'), c.req.header('authorization')))
    )
      throw rejected()
    const run = job.test?.run ?? lookup(state, job.run)
    const p = job.test?.project ?? connected(state, run.project)
    const method = c.req.method
    if (step === 'claim' && method === 'POST' && !job.claimed) {
      job.claimed = true
      await save()
      return c.json({
        job: { id, role: job.role, deadline: job.deadline, test: !!job.test },
        project: p,
        run,
        runtime: c.env.SANDBOX ? 'container' : 'process',
      })
    }
    if (!job.claimed) throw rejected()
    if (step === 'active' && method === 'GET') return c.json({ ok: true })
    if (step === 'failed' && method === 'POST') {
      failure(
        state,
        job,
        z
          .string()
          .min(1)
          .max(600)
          .parse((await c.req.json<{ error?: string }>()).error),
      )
      await save()
      await destroyRuntime(c.env, job)
      return c.json({ ok: true })
    }
    if (job.role === 'publish') {
      if (run.status !== 'publishing') throw rejected()
      if (step === bundle && method === 'GET') {
        const saved = (run as Run & { saved?: { source: string; sha: string } }).saved
        const data = await c.env.MEDIA.get(
          saved ? saved.source + '/checkpoint-' + saved.sha : run.id + '/' + bundle,
        )
        if (!data) throw Error('Missing reviewed bundle.')
        return c.body(data.body as unknown as ReadableStream)
      }
      if (method !== 'POST') throw rejected()
      if (step === 'applied' && run.repositories) {
        const { id: repoId } = await c.req.json<{ id: string }>()
        const row = pinned(p, run).find((x) => x.repo.id === repoId)
        if (!row?.rev.candidate || (await source.head(row.repo)) !== row.rev.candidate)
          throw rejected()
        row.rev.published = true
      } else if (step === 'published') {
        if (
          !run.candidate ||
          (await remoteHead(source, p, run)) !== run.candidate ||
          run.repositories?.some((rev) => rev.candidate && !rev.published)
        )
          throw rejected()
        if (run.saveRegression) rememberCheck(state, p, run.saveRegression)
        run.status = 'approved'
        run.decided = Date.now()
        remove(state, job)
      } else throw rejected()
      await save()
      return c.json({ ok: true })
    }
    if (run.status !== 'verifying') throw rejected()
    if (step.startsWith('runtime-')) return runtimeStep(c, step, job, run, p, save)
    if (job.test) {
      if (step !== 'tested' || method !== 'POST' || (await source.head(p)) !== run.base)
        throw rejected()
      const t = state.tests.find((t) => t.id === job.run)
      if (!t) throw rejected()
      t.checks = checks.parse((await c.req.json<{ checks?: string[] }>()).checks)
      remove(state, job)
      await save()
      return c.json({ ok: true })
    }
    if (method === 'PUT') {
      const size = Number(c.req.header('content-length'))
      if (
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > 64 * 1024 * 1024 ||
        (step !== bundle &&
          !/^(desktop|mobile|host|guest|terminal)-(before|after)\.(png|webm)$/.test(step))
      )
        throw rejected()
      await c.env.MEDIA.put(evidenceKey(run, step), await c.req.arrayBuffer(), {
        onlyIf: { etagDoesNotMatch: '*' },
      })
      return c.json({ ok: true })
    }
    if (step !== 'verified' || method !== 'POST') throw rejected()
    const data = result.parse(await c.req.json())
    if (run.repositories) {
      const rows = pinned(p, run)
      const changed = rows.filter((x) => x.rev.candidate)
      const primary = changed.find((x) => x.rev.id === data.preview)
      if (!primary || changed.length !== data.changes?.length) throw rejected()
      for (const { rev } of changed) {
        const change = data.changes.find((row) => row.id === rev.id)
        if (!change) throw rejected()
        rev.diff = change.diff
        rev.commitCount = change.commitCount
        rev.checks = change.checks
      }
      if (primary.rev.commitCount !== data.commitCount) throw rejected()
      run.candidate = primary.rev.candidate
      run.previewRepo = primary.rev.id
      run.recording = recording(primary.repo)
      if (combinedDiff(run.repositories) !== data.diff) throw rejected()
    } else if (data.preview || data.changes) throw rejected()
    run.diff = data.diff
    run.commitCount = data.commitCount
    run.checks = data.checks
    run.verification = data.verification
    for (const file of [bundle, ...evidence(run)])
      if (!(await c.env.MEDIA.head(evidenceKey(run, file)))) throw Error('Missing review artifact.')
    deliver(state, run)
    remove(state, job)
    await save()
    return c.json({ ok: true })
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
      if (env.DEPLOY_ID) await acknowledge(env.DB, env.DEPLOY_ID)
      if (!(await due(env.DB))) return
      for (let i = 0; i < 4; i++) {
        const current = await load(env)
        const { state } = current
        if (held(state.hold) || state.jobs.length >= 4) return
        const next = state.runs.findLast((r) => r.status === 'queued' && r.imported)
        if (!next) return
        await dispatch(env, current, connected(state, next.project), next, 'build')
      }
    },
  })
}
