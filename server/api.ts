import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { statSync, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { z } from 'zod'
import { errorText, Store } from './store.ts'
import { views, viewsFor, type View } from '../src/model.ts'

const view = z.enum(['desktop', 'mobile', 'terminal', 'host', 'guest'])
const momentSchema = z.strictObject({ device: view, seconds: z.number().min(0).max(1800) })
const regionSchema = z
  .strictObject({
    device: view,
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .refine(
    ({ device, x, y, width, height }) =>
      x + width <= views[device].width && y + height <= views[device].height,
    'The selection must be inside the screenshot.',
  )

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
  app.get('/api/state', (c) => c.json(store.state))
  app.post('/api/projects', async (c) => {
    const { path } = z.object({ path: z.string().min(1) }).parse(await c.req.json())
    return c.json(store.add(path))
  })
  app.post('/api/projects/:id/reload', (c) => c.json(store.reload(c.req.param('id'))))
  app.post('/api/settings', async (c) => {
    const { timeout } = z
      .object({ timeout: z.number().int().min(1).max(30) })
      .parse(await c.req.json())
    store.state.timeout = timeout
    store.save()
    return c.json({ timeout })
  })
  app.post('/api/runs', async (c) => {
    const { project, goal, criteria } = z
      .object({
        project: z.string(),
        goal: z.string().trim().min(1).max(1200),
        criteria: z.string().trim().max(120),
      })
      .parse(await c.req.json())
    const run = store.start(project, goal, criteria)
    void store.execute(run)
    return c.json({ id: run.id }, 202)
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment } = z
      .object({
        action: z.enum(['approve', 'reject', 'redirect', 'cancel']),
        reason: z.string().trim().max(1200).default(''),
        region: regionSchema.optional(),
        moment: momentSchema.optional(),
      })
      .parse(await c.req.json())
    store.decide(c.req.param('id'), action, reason, region, moment)
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', (c) => {
    const run = store.run(c.req.param('id'))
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
