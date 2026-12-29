import { readScenes } from './scenes.ts'
import { hasMedia, hasVideo } from '../src/verification.ts'
import { evidence } from './objective.ts'
import { changeIdeas } from './backlog.ts'
import { membership, modify, selection } from './links.ts'
import { localHead } from './multi.ts'
import { connect as connectRepository } from './git.ts'
import { ownerProof } from './proof.ts'
import { updateMemory, followup } from './memory.ts'
import { updatePreferences } from './preferences.ts'
import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { statSync, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { z } from 'zod'
import { codex } from './builder.ts'
import { errorText, Store } from './store.ts'
import { discoverContext, projectContext } from './project-map.ts'
import { observedProject } from './verify.ts'
import { inspect, clean, validateProject } from './git.ts'
import { connection, inspection, settings, objectiveGoal, pathRule } from './contract.ts'
import { preview } from './profile.ts'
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
      scenes: Object.fromEntries(
        store.state.runs.flatMap((run) => {
          const scenes = readScenes(store.dir, run)
          return scenes.length ? [[run.id, scenes]] : []
        }),
      ),
      ...projectLists(store.state),
      agent: store.agent,
      autonomyAvailable: true,
      refinementAvailable: !!store.builder.ask,
      pendingOpinions:
        store.builder === codex
          ? store.state.runs.filter((r) => store.active.has('opinion/' + r.id)).map((r) => r.id)
          : undefined,
      autonomyConnection: store.autonomy.connection,
      occupiedSlots: store.occupiedSlots,
    }),
  )
  app.post('/api/autonomy', async (c) => {
    store.autonomy.control(await c.req.json())
    void store.autonomy.tick()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/ideas', async (c) => {
    const p = store.project(c.req.param('id'))
    const plan = changeIdeas(store.state, p.id, await c.req.json())
    if (plan) {
      const run = store.start(p.id, '', '', undefined, undefined, { promotion: plan })
      void store.execute(run)
      return c.json({ id: run.id }, 202)
    }
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/inspect', async (c) => {
    const { path, entry } = inspection.parse(await c.req.json())
    return c.json(preview(inspect(path, entry)))
  })
  app.post('/api/projects/discover', async (c) => {
    const input = z
      .strictObject({
        path: z.string(),
        base: z.string(),
        entry: pathRule,
        goal: objectiveGoal,
        staticSite: z.boolean(),
        readOnly: z.array(pathRule).max(64),
      })
      .parse(await c.req.json())
    return c.json(discoverContext(input))
  })
  app.post('/api/projects/:id/context', async (c) => {
    const { version, goal, observe } = z
      .strictObject({ version: z.string(), goal: objectiveGoal, observe: z.boolean().optional() })
      .parse(await c.req.json())
    const p = store.project(c.req.param('id'))
    if (version !== (p.version ?? p.id) || p.repository || p.github)
      throw Error('Project settings changed. Reopen the task.')
    const { base } = clean(p.path)
    validateProject(p, base)
    if (observe) {
      if (!p.shareRuntime) throw Error('Enable runtime sharing in project settings first.')
      return store.prepare('map/' + p.id, c.req.raw.signal, async (signal) => {
        const observed = await observedProject(p, base, signal)
        if (store.project(p.id) !== p || clean(p.path).base !== base)
          throw Error('Project changed. Refresh the project context.')
        return c.json(projectContext(observed, base, goal).plan)
      })
    }
    return c.json(projectContext(p, base, goal).plan)
  })
  app.post('/api/projects/test', async (c) => {
    const { path, profile, base, keep } = connection
      .required()
      .extend({ keep: z.array(z.string().uuid()).max(8).optional() })
      .parse(await c.req.json())
    return c.json(await store.rehearse(path, profile, base, c.req.raw.signal, keep))
  })
  app.post('/api/projects/:id/preview', async (c) => {
    const { version, agent } = z
      .strictObject({ version: z.string(), agent: z.string() })
      .parse(await c.req.json())
    return c.json(await store.previewApp(c.req.param('id'), version, agent, c.req.raw.signal))
  })
  app.get('/api/projects/:id/preview/:token', (c) => {
    const data = store.screenshots.get(
      c.req.param('token'),
      store.project(c.req.param('id')),
      store.agent,
    )
    return c.body(new Uint8Array(Buffer.from(data, 'base64')), 200, { 'Content-Type': 'image/png' })
  })
  app.post('/api/projects/:id/refine', async (c) =>
    c.json(await store.refine(c.req.param('id'), await c.req.json(), c.req.raw.signal)),
  )
  app.post('/api/projects', async (c) => {
    const { path, profile, base } = connection.parse(await c.req.json())
    return c.json(store.add(path, profile, base))
  })
  app.post('/api/projects/:id/repositories', async (c) => {
    const input = membership.parse(await c.req.json())
    const id = c.req.param('id')
    const fresh =
      input.action === 'save' ? connectRepository(input.path, input.profile, input.base) : undefined
    const project = modify(store.state, id, input, store.autonomy.reserved(id), fresh)
    store.save()
    return c.json(project)
  })
  app.post('/api/projects/:id/disconnect', (c) => {
    if (store.autonomy.reserved(c.req.param('id')))
      throw Error('Stop Autonomy before disconnecting.')
    disconnect(store.state, c.req.param('id'))
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/memory', async (c) => {
    updateMemory(store.state, c.req.param('id'), await c.req.json())
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/runs/:id/outcome', async (c) => {
    followup(store.state, c.req.param('id'), await c.req.json())
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/preferences', async (c) => {
    updatePreferences(store.state, c.req.param('id'), await c.req.json())
    store.save()
    return c.json({ ok: true })
  })
  app.post('/api/projects/:id/settings', async (c) => {
    const { profile, base, keep, taskLimit } = settings
      .extend({ keep: z.array(z.string().uuid()).max(8).optional() })
      .parse(await c.req.json())
    return c.json(store.configure(c.req.param('id'), profile, base, keep, taskLimit))
  })
  app.post('/api/settings', async (c) => {
    const { timeout, localAgent, localReviewer, autoVisualRepair } = z
      .object({
        timeout: z.number().int().min(1).max(240).optional(),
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
    if (timeout) store.state.timeout = timeout
    store.drain()
    store.save()
    return c.json({ timeout: store.state.timeout })
  })
  app.post('/api/runs', async (c) => {
    const {
      project,
      waitFor,
      repositories,
      version,
      goal,
      criteria,
      defect,
      proof,
      screenshot,
      evidence: notes,
      effort,
      recommendedHigh,
      contextPin,
    } = z
      .strictObject({
        project: z.string(),
        waitFor: z.uuid().optional(),
        repositories: selection,
        version: z.string().optional(),
        defect: z.boolean().optional(),
        proof: ownerProof.optional(),
        screenshot: z.string().uuid().optional(),
        evidence: evidence.optional(),
        effort: z.enum(['auto', 'standard', 'high']).optional(),
        recommendedHigh: z.boolean().optional(),
        contextPin: z
          .strictObject({ base: z.string().regex(/^[a-f0-9]{40}$/), version: z.string() })
          .optional(),
        goal: objectiveGoal,
        criteria: z.string().trim().max(120).default(''),
      })
      .parse(await c.req.json())
    const run = store.start(project, goal, criteria, undefined, undefined, {
      repositories,
      waitFor,
      version,
      defect,
      proof,
      screenshot,
      evidence: notes,
      effort: effort ?? (store.builder.ask && !store.state.preview ? 'auto' : undefined),
      recommendedHigh,
      contextPin,
    })
    void store.execute(run)
    return c.json({ id: run.id }, 202)
  })
  app.get('/api/runs/:id/head', (c) => {
    const run = store.evidence(c.req.param('id'))
    if (run.repositories) return c.json(localHead(store.project(run.project), run))
    const { branch, base } = clean(store.project(run.project).path)
    if (branch !== run.branch)
      throw new Error('Switch back to ' + run.branch + ' before reviewing this change.')
    return c.json({ head: base })
  })
  app.post('/api/runs/:id/opinion', async (c) => {
    const input = z
      .strictObject({
        candidate: z.string().regex(/^[0-9a-f]{40}$/),
        agent: z.enum(['Codex', 'Claude Code']),
        screenshots: z.boolean(),
      })
      .parse(await c.req.json())
    return c.json(await store.secondOpinion(c.req.param('id'), input, c.req.raw.signal))
  })
  app.post('/api/runs/:id', async (c) => {
    const { action, reason, region, moment, edit, saveCheck, reviewMs } = decision.parse(
      await c.req.json(),
    )
    store.decide(c.req.param('id'), action, reason, region, moment, edit, saveCheck, reviewMs)
    return c.json({ ok: true })
  })
  app.get('/api/media/:id/:file', (c) => {
    const run = store.evidence(c.req.param('id'))
    const file = c.req.param('file')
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
