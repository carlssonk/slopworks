import { editTeam } from './team.ts'
import { updatePreferences } from './preferences.ts'
import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { statSync, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { z } from 'zod'
import { codex, suggestLocally } from './builder.ts'
import { errorText, Store } from './store.ts'
import { inspect, clean } from './git.ts'
import { connection, settings, suggestionRequest } from './contract.ts'
import { preview, suggestionPacket, parseSuggestion } from './profile.ts'
import { projectLists, disconnect } from './projects.ts'
import { decision } from './decision.ts'
import { viewsFor, type View } from '../src/model.ts'

export function api(store: Store, port: number) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    const host = c.req.header('host')
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host ?? ''))
      return c.text('Loopback only', 403)
    if (
      !['GET', 'HEAD'].includes(c.req.method) &&
      (c.req.header('origin') !== 'http://' + host ||
        c.req.header('content-type') !== 'application/json')
    )
      return c.text('Local requests only', 403)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cache-Control', 'no-store')
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    c.header('Cross-Origin-Resource-Policy', 'same-origin')
    await next()
  })
  app.onError((e, c) => c.json({ error: errorText(e) }, 400))
  app.get('/api/state', (c) =>
    c.json({
      ...store.state,
      ...projectLists(store.state),
      agent: store.agent,
      autonomyAvailable: true,
      autonomyConnection: store.autonomy.connection,
      studioAvailable: store.studioAvailable,
      splitAvailable: store.studioAvailable,
      exploreAvailable: !!store.builder.ask,
      approachConnection: store.lead?.connection,
      occupiedSlots: store.occupiedSlots,
    }),
  )
  app.post('/api/autonomy', async (c) => {
    store.autonomy.control(await c.req.json())
    void store.autonomy.tick()
    return c.json({ ok: true })
  })
  app.post('/api/projects/inspect', async (c) => {
    const { path } = connection.pick({ path: true }).parse(await c.req.json())
    return c.json(preview(inspect(path)))
  })
  app.post('/api/projects/suggest', async (c) => {
    if (store.builder !== codex || store.active.size)
      throw new Error('Use an idle local Codex or Claude Code runner.')
    const { path, profile, base } = suggestionRequest.parse(await c.req.json())
    const scan = inspect(path, profile.entry)
    const edits = await suggestLocally(
      suggestionPacket(scan, profile, base),
      store.state.localAgent,
      AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(120000)]),
    )
    return c.json({ checks: parseSuggestion(edits) })
  })
  app.post('/api/projects', async (c) => {
    const { path, profile, base } = connection.parse(await c.req.json())
    return c.json(store.add(path, profile, base))
  })
  app.post('/api/projects/:id/approaches', async (c) => {
    const ideas = await store.suggestApproaches(
      c.req.param('id'),
      await c.req.json(),
      c.req.raw.signal,
    )
    return c.json({ ideas })
  })
  app.post('/api/projects/:id/disconnect', (c) => {
    if (store.autonomy.reserved(c.req.param('id')))
      throw Error('Stop Autonomy before disconnecting.')
    disconnect(store.state, c.req.param('id'))
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/preferences', async (c) => {
    updatePreferences(store.state, c.req.param('id'), await c.req.json())
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/settings', async (c) => {
    const { profile, base } = settings.parse(await c.req.json())
    return c.json(store.configure(c.req.param('id'), profile, base))
  })
  app.post('/api/team', async (c) => {
    const body = await c.req.json()
    store.state.team = editTeam({ ...store.state, agent: store.agent }, body)
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/settings', async (c) => {
    const { timeout, localAgent, parallel, localReviewer, autoVisualRepair } = z
      .object({
        timeout: z.number().int().min(1).max(240),
        parallel: z.number().int().min(1).max(3).optional(),
        autoVisualRepair: z.boolean().optional(),
        localReviewer: z.enum(['Codex', 'Claude Code', 'adapter']).nullable().optional(),
        localAgent: z.enum(['Codex', 'Claude Code']).nullable().optional(),
      })
      .parse(await c.req.json())
    if (localAgent !== undefined && store.builder === codex) {
      if (store.active.size && (localAgent ?? undefined) !== store.state.localAgent)
        throw new Error('Wait for local runs to finish before changing agents.')
      store.state.localAgent = localAgent ?? undefined
    }
    if (localReviewer !== undefined) store.state.localReviewer = localReviewer ?? undefined
    if (autoVisualRepair !== undefined) store.state.autoVisualRepair = autoVisualRepair
    if (!store.state.localReviewer) store.state.autoVisualRepair = false
    store.state.timeout = timeout
    if (parallel) store.state.parallel = parallel
    store.drain()
    store.save()
    return c.json({ timeout })
  })
  app.post('/api/runs', async (c) => {
    const { project, goal, criteria, mode, directions, builders } = z
      .object({
        project: z.string(),
        mode: z.enum(['solo', 'studio', 'explore', 'split']).optional(),
        directions: z.array(z.string()).length(2).optional(),
        builders: z.array(z.string()).length(2).optional(),
        goal: z.string().trim().min(1).max(1200),
        criteria: z.string().trim().max(120),
      })
      .parse(await c.req.json())
    const run = store.start(project, goal, criteria, undefined, undefined, {
      mode,
      directions,
      builders,
    })
    void store.execute(run)
    return c.json({ id: run.id }, 202)
  })
  app.get('/api/runs/:id/head', (c) => {
    const run = store.evidence(c.req.param('id'))
    const { branch, base } = clean(store.project(run.project).path)
    if (branch !== run.branch)
      throw new Error('Switch back to ' + run.branch + ' before reviewing this change.')
    return c.json({ head: base })
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment, edit, option } = decision.parse(await c.req.json())
    store.decide(c.req.param('id'), action, reason, region, moment, edit, option)
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', (c) => {
    const run = store.evidence(c.req.param('id'))
    const file = c.req.param('file')
    const match = /^(desktop|mobile|terminal|host|guest)-(before|after)\.(png|webm)$/.exec(file)
    if (
      !match ||
      !run.checks?.length ||
      !viewsFor(run.recording?.kind).includes(match[1] as View) ||
      (match[3] === 'webm' && !run.recording)
    )
      return c.notFound()
    const path = join(store.dir, run.id, file)
    const size = statSync(path, { throwIfNoEntry: false })?.size
    if (!size) return c.notFound()
    c.header('Content-Type', match[3] === 'webm' ? 'video/webm' : 'image/png')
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
