import { serve } from '@hono/node-server'
import { resolve, join } from 'node:path'
import { mkdirSync, existsSync } from 'node:fs'
import { example, sample } from './examples.ts'

import { lockRunner, RunnerBusy } from './runner-lock.ts'
import { Phone } from './phone.ts'
import { readPhoneSite } from './phone-site.ts'
import { Tasks } from './tasks.ts'
import { Store } from './store.ts'
import { api } from './api.ts'

const demo = process.argv.includes('--demo')
const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT ?? (demo ? 4318 : 4317))
const url = 'http://127.0.0.1:' + port
const previous = existsSync('.frame-local/state.json') && !existsSync('.slopworks-local/state.json')
const dir = demo
  ? resolve('.slopworks-demo')
  : resolve(
      process.env.SLOPWORKS_DATA ??
        process.env.FRAME_DATA ??
        (previous ? '.frame-local' : '.slopworks-local'),
    )
mkdirSync(dir, { recursive: true, mode: 0o700 })
try {
  lockRunner(dir)
} catch (error) {
  if (!(error instanceof RunnerBusy)) throw error
  // Only reuse a server if the requested port and the data directory agree.
  if (dev && error.pid && port > 0) {
    const active = await fetch(url + '/api/health', {
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    })
      .then(
        async (response) =>
          response.ok && ((await response.json()) as { pid?: number }).pid === error.pid,
      )
      .catch(() => false)
    if (active) {
      console.log('Slopworks is already running at ' + url + ' (PID ' + error.pid + ').')
      console.log('To reload code changes, stop that server and run pnpm dev again.')
      process.exit(0)
    }
  }
  console.error(error.message)
  process.exit(1)
}
// A duplicate launch must not replace the running server's client bundle.
if (dev) {
  const { build } = await import('vite')
  await build()
}
const store = new Store(dir)
const phone = demo ? undefined : new Phone(dir, { site: readPhoneSite() })
const tasks = demo
  ? undefined
  : new Tasks(store, undefined, (alert) => {
      void phone?.notify(alert).catch(() => {})
    })
if (phone?.enabled) {
  try {
    await phone.start(api(store, port, { phone, tasks, remote: true }).fetch)
  } catch {
    console.warn('Phone access unavailable. Check the proxy and port in Settings.')
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.once(signal, async () => {
    phone?.shutdown()
    const stopped = tasks?.shutdown()
    for (const controller of store.active.values()) controller.abort('Runner stopped.')
    await stopped
    process.exit(0)
  })
if (demo) {
  for (const kind of ['cli', 'browser', 'game'] as const) {
    if (store.state.projects.some((p) => p.path === join(dir, kind))) continue
    console.log('Recording ' + kind + ' example…')
    await example(store, kind)
  }
} else await sample(store)
serve({ fetch: api(store, port, { phone, tasks }).fetch, port, hostname: '127.0.0.1' }, () =>
  console.log('Slopworks → ' + url),
)
