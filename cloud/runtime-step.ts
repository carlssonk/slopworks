import type { Context } from 'hono'
import { z } from 'zod'
import type { Bindings, AppEnv } from './app.ts'
import type { Project, Run } from '../src/model.ts'
import { pinned } from '../server/links.ts'
import { rejected } from './jobs.ts'
import type { Job } from './protocol.ts'
import type { ReadableStream as WorkerStream } from '@cloudflare/workers-types'

export async function destroyRuntime(env: Bindings, job: Job) {
  if (!job.runtime || !env.SANDBOX) return
  await env.SANDBOX.getByName(job.runtime)
    .fetch('https://internal/runtime/stop', { method: 'POST' })
    .catch(() => console.warn('Runtime cleanup deferred to alarm.'))
}

export async function runtimeStep(
  c: Context<AppEnv>,
  step: string,
  job: Job,
  run: Run,
  project: Project,
  save: () => Promise<void>,
) {
  const method = c.req.method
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
