import { keepRegressions } from './proof.ts'
import { readScenes } from './scenes.ts'
import { hasMedia, hasVideo } from '../src/verification.ts'
import { z } from 'zod'
import { membership, modify } from './links.ts'
import { localHead } from './multi.ts'
import { connect as connectRepository } from './git.ts'
import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { Phone, cookieName, cookieOptions } from './phone.ts'
import { phoneAsset, phoneOperation } from './phone-routes.ts'
import type { Tasks } from './tasks.ts'
import { serveStatic } from '@hono/node-server/serve-static'
import { statSync, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { Store } from './store.ts'
import { errorText, reviewSummary, submissionProject } from './reviews.ts'
import { inspect, clean, localBranches } from './git.ts'
import { rehearseProject } from './verify.ts'
import { connection, inspection, settings } from './contract.ts'
import { preview } from './profile.ts'
import { projectLists, disconnect } from './projects.ts'
import { viewsFor, repoNames, taskBusy, type View } from '../src/model.ts'

type LocalServices = { phone?: Phone; tasks?: Tasks; remote?: boolean }
type Device = NonNullable<ReturnType<Phone['device']>>

export function api(store: Store, port: number, services: LocalServices = {}) {
  const { phone, tasks, remote } = services
  const app = new Hono<{ Variables: { device: Device } }>()
  app.use('*', async (c, next) => {
    const host = c.req.header('host')
    if (
      remote
        ? !phone?.origin ||
          phone.origin !== 'https://' + host ||
          c.req.header('x-forwarded-proto') === 'http'
        : !['127.0.0.1:' + port, 'localhost:' + port].includes(host ?? '')
    )
      return c.text('Loopback only', 403)
    if (
      !['GET', 'HEAD'].includes(c.req.method) &&
      (c.req.header('origin') !== (remote ? phone?.origin : 'http://' + host) ||
        c.req.header('content-type') !== 'application/json')
    )
      return c.text('Local requests only', 403)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cache-Control', 'no-store')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    c.header('Referrer-Policy', 'no-referrer')
    if (remote && phone) {
      const path = c.req.path
      const read = c.req.method === 'GET' || c.req.method === 'HEAD'
      if (!phone.signIn) {
        if (read && phoneAsset(path)) return next()
        if (c.req.method === 'POST' && path === '/api/phone/pair') return next()
      }
      const device = phone.signIn
        ? await phone.signedIn(c.req.raw)
        : phone.device(getCookie(c, cookieName))
      if (!device) {
        if (phone.signIn) {
          c.header('X-Slopworks-Access', 'required')
          return c.json({ error: 'Sign in again to continue.' }, 401)
        }
        c.header('X-Slopworks-Pair', 'required')
        return c.json({ error: 'Pair this device on the Mac.' }, 401)
      }
      if (!phoneOperation(c.req.method, path))
        return c.json({ error: 'Use the Mac to manage Slopworks.' }, 403)
      c.set('device', device)
    }
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({ maxSize: 5_100_000, onError: (c) => c.json({ error: 'Request too large.' }, 413) }),
  )
  app.onError((e, c) => c.json({ error: errorText(e) }, 400))
  if (phone && remote) {
    app.post('/api/phone/pair', bodyLimit({ maxSize: 512 }), async (c) => {
      setCookie(c, cookieName, phone.pair(await c.req.json()), cookieOptions)
      return c.json({ ok: true })
    })
    app.post('/api/phone/signout', (c) => {
      phone.revoke(c.get('device').id)
      if (!phone.signIn) setCookie(c, cookieName, '', { ...cookieOptions, maxAge: 0 })
      return c.json({ ok: true })
    })
    app.get('/api/phone/notifications', (c) => c.json(phone.notifications(c.get('device'))))
    app.post('/api/phone/notifications', async (c) => {
      const input = z.strictObject({ subscription: z.unknown() }).parse(await c.req.json())
      phone.subscribe(c.get('device'), input.subscription)
      return c.json({ ok: true })
    })
  }
  if (phone && !remote) {
    app.get('/api/phone', (c) => c.json(phone.status()))
    app.post('/api/phone', async (c) => {
      const command = z
        .discriminatedUnion('action', [
          z.strictObject({ action: z.literal('pair') }),
          z.strictObject({ action: z.literal('enable') }),
          z.strictObject({ action: z.literal('disable') }),
          z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
        ])
        .parse(await c.req.json())
      if (command.action === 'pair' || command.action === 'enable') {
        if (command.action !== (phone.signIn ? 'enable' : 'pair'))
          return c.json({ error: 'Check the sign-in method in Settings.' }, 400)
        await phone.start(api(store, port, { ...services, remote: true }).fetch)
        return c.json(phone.signIn ? phone.status() : await phone.issue())
      }
      if (command.action === 'disable') phone.disable()
      else phone.revoke(command.id)
      return c.json(phone.status())
    })
  }
  if (tasks) {
    app.post('/api/tasks', async (c) => c.json({ id: tasks.start(await c.req.json()).id }, 202))
    app.post('/api/tasks/:id', async (c) =>
      c.json({ id: tasks.update(c.req.param('id'), await c.req.json()).id }),
    )
  }
  // A second local launch can identify the lock owner without loading review data.
  app.get('/api/health', (c) => c.json({ pid: process.pid }))
  app.get('/api/state', (c) => {
    const lists = projectLists(store.state)
    if (remote) {
      const tag = '"' + store.version + '"'
      c.header('ETag', tag)
      if (c.req.header('if-none-match') === tag) return c.body(null, 304)
      for (const field of ['projects', 'disconnected'] as const) {
        lists[field] = lists[field].map((p) => {
          const [main, ...linked] = repoNames(p)
          return { ...p, path: main.key, linked: linked.map((r) => ({ ...r, path: r.key })) }
        })
      }
    }
    return c.json({
      ...(phone && { access: remote ? 'phone' : 'local' }),
      ...(remote && phone?.signIn && { emailLogin: true }),
      ...(tasks && {
        agents: tasks.agents,
        tasks: store.state.tasks ?? [],
        terminalProjects: store.state.terminalProjects,
      }),
      runs: store.state.runs,
      autopilots: store.state.autopilots,
      timeout: store.state.timeout,
      scenes: Object.fromEntries(
        store.state.runs.flatMap((run) => {
          const scenes = readScenes(store.dir, run)
          return scenes.length ? [[run.id, scenes]] : []
        }),
      ),
      ...lists,
    })
  })
  app.use('/api/projects/:id/*', async (c, next) => {
    if (
      c.req.method === 'POST' &&
      store.state.tasks?.some((t) => t.project === c.req.param('id') && taskBusy(t))
    )
      return c.json({ error: 'Stop the active task before changing this project.' }, 409)
    await next()
  })
  if (tasks && !remote) {
    app.post('/api/projects/:id/terminal', async (c) => {
      const { enabled, version } = z
        .strictObject({
          enabled: z.boolean(),
          version: z.string().min(1),
        })
        .parse(await c.req.json())
      const p = store.project(c.req.param('id'))
      if (version !== (p.version ?? p.id)) throw Error('Project settings changed. Reopen setup.')
      if (enabled) (store.state.terminalProjects ??= {})[p.id] = version
      else delete store.state.terminalProjects?.[p.id]
      store.save()
      return c.json({ ok: true })
    })
  }
  app.post('/api/projects/inspect', async (c) => {
    const { path, entry } = inspection.parse(await c.req.json())
    return c.json(preview(inspect(path, entry)))
  })
  app.post('/api/projects/test', async (c) => {
    const { path, profile, base, keep } = connection
      .required()
      .extend({ keep: z.array(z.uuid()).max(8).optional() })
      .parse(await c.req.json())
    const p = connectRepository(path, profile, base)
    keepRegressions(
      p,
      store.state.projects.find((r) => r.path === p.path && !r.disconnected),
      keep,
    )
    const { checks } = await rehearseProject(
      p,
      base,
      AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(180000)]),
    )
    if (clean(p.path).base !== base) throw Error('Branch changed. Inspect again.')
    return c.json({ base, checks })
  })
  app.get('/api/projects/:id/branches', (c) => {
    const p = store.project(c.req.param('id'))
    return c.json(repoNames(p).map((repo) => ({ id: repo.id, ...localBranches(repo) })))
  })
  app.post('/api/projects', async (c) => {
    const { path, profile, base } = connection.parse(await c.req.json())
    return c.json(store.add(path, profile, base))
  })
  app.post('/api/projects/:id/repositories', async (c) => {
    const input = membership.parse(await c.req.json())
    const id = c.req.param('id')
    const fresh =
      input.action === 'save' ? connectRepository(input.path, input.profile, input.base) : undefined
    const project = modify(store.state, id, input, false, fresh)
    store.save()
    return c.json(project)
  })
  app.post('/api/projects/:id/disconnect', (c) => {
    disconnect(store.state, c.req.param('id'))
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/settings', async (c) => {
    const { profile, base, keep } = settings
      .extend({ keep: z.array(z.string().uuid()).max(8).optional() })
      .parse(await c.req.json())
    return c.json(store.configure(c.req.param('id'), profile, base, keep))
  })
  app.get('/api/projects', (c) => c.json(projectLists(store.state).projects.map(submissionProject)))
  app.post('/api/autopilot', async (c) => {
    const input = await c.req.json<{ action?: string }>()
    if (remote && input?.action !== 'stop')
      return c.json({ error: 'Start Autopilot in a task.' }, 403)
    const result = store.autopilot(input)
    tasks?.reconcile()
    return c.json(result)
  })
  app.post('/api/autopilot/:id/reviews', async (c) => {
    const run = store.pushAutopilot(c.req.param('id'), await c.req.json())
    return c.json({ id: run.id }, 202)
  })
  app.get('/api/reviews/:id', (c) => c.json(reviewSummary(store.run(c.req.param('id')))))
  app.post('/api/reviews', async (c) => {
    const run = store.submit(await c.req.json())
    return c.json({ id: run.id }, 202)
  })
  app.get('/api/runs/:id/head', (c) => {
    const run = store.run(c.req.param('id'))
    if (run.repositories) return c.json(localHead(store.project(run.project), run))
    const { branch, base } = clean(store.project(run.project).path)
    if (branch !== run.branch)
      throw new Error('Switch back to ' + run.branch + ' before reviewing this change.')
    return c.json({ head: base })
  })
  app.post('/api/runs/:id', async (c) => {
    store.decide(c.req.param('id'), await c.req.json())
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', (c) => {
    const id = c.req.param('id')
    const file = c.req.param('file')
    if (/^reference-[a-f0-9-]{36}\.png$/.test(file)) {
      const task = store.state.tasks?.find((t) => t.id === id)
      if (!task?.messages.some((m) => !m.review && m.attachment === file)) return c.notFound()
      c.header('Content-Type', 'image/png')
      return c.body(
        Readable.toWeb(createReadStream(join(store.dir, id, file))) as ReadableStream<Uint8Array>,
      )
    }
    const run = store.run(id)
    const match = /^(desktop|mobile|terminal|host|guest)-(before|after)\.(png|webm)$/.exec(file)
    const scene = /^scene-([a-z0-9-]+)-(before|after)\.(png|webm)$/.exec(file)
    if (scene) {
      if (
        !readScenes(store.dir, run).some(
          (s) => s.id === scene[1] && (scene[3] === 'png' || s.video),
        )
      )
        return c.notFound()
    } else if (
      !match ||
      !run.checks?.length ||
      !hasMedia(run) ||
      !viewsFor(run.recording?.kind).includes(match[1] as View) ||
      (match[3] === 'webm' && !hasVideo(run))
    )
      return c.notFound()
    const path = join(store.dir, run.id, file)
    const size = statSync(path, { throwIfNoEntry: false })?.size
    if (!size) return c.notFound()
    c.header('Content-Type', file.endsWith('.webm') ? 'video/webm' : 'image/png')
    c.header('Accept-Ranges', 'bytes')
    let start = 0,
      end = size - 1
    const range = c.req.header('range')
    if (range) {
      const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (parts) {
        start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
        if (parts[1] && parts[2]) end = Math.min(end, Number(parts[2]))
      }
      if (!parts || start > end) {
        c.header('Content-Range', 'bytes */' + size)
        return c.body(null, 416)
      }
      c.header('Content-Range', `bytes ${start}-${end}/${size}`)
    }
    c.header('Content-Length', String(end - start + 1))
    return c.body(
      Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>,
      range ? 206 : 200,
    )
  })
  app.use('/*', serveStatic({ root: './dist' }))
  return app
}
