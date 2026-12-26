import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { errorText, Store } from './store.ts'
import { devices } from '../src/model.ts'

const regionSchema = z
  .strictObject({
    device: z.enum(['desktop', 'mobile']),
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .refine(
    ({ device, x, y, width, height }) =>
      x + width <= devices[device].width && y + height <= devices[device].height,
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
    const { action, reason, region } = z
      .object({
        action: z.enum(['approve', 'reject', 'redirect', 'cancel']),
        reason: z.string().trim().max(1200).default(''),
        region: regionSchema.optional(),
      })
      .parse(await c.req.json())
    store.decide(c.req.param('id'), action, reason, region)
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', (c) => {
    const run = store.run(c.req.param('id'))
    const file = z
      .string()
      .regex(/^(desktop|mobile)-(before|after)\.png$/)
      .parse(c.req.param('file'))
    if (!run.checks) return c.notFound()
    c.header('Content-Type', 'image/png')
    return c.body(new Uint8Array(readFileSync(join(store.dir, run.id, file))))
  })
  app.use('/*', serveStatic({ root: './dist' }))
  return app
}
