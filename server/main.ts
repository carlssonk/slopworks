import { serve } from '@hono/node-server'
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { example } from './examples.ts'
import { commandBuilder } from './builder.ts'
import { Store } from './store.ts'
import { api } from './api.ts'

const demo = process.argv.includes('--demo')
const port = Number(process.env.PORT ?? (demo ? 4318 : 4317))
const previous = existsSync('.frame-local/state.json') && !existsSync('.slopworks-local/state.json')
const dir = demo
  ? resolve('.slopworks-demo')
  : resolve(
      process.env.SLOPWORKS_DATA ??
        process.env.FRAME_DATA ??
        (previous ? '.frame-local' : '.slopworks-local'),
    )
mkdirSync(dir, { recursive: true, mode: 0o700 })
const lock = join(dir, 'runner.pid')
if (existsSync(lock)) {
  const pid = Number(readFileSync(lock, 'utf8'))
  try {
    process.kill(pid, 0)
    throw new Error('Slopworks already has a runner using ' + dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
  }
}
writeFileSync(lock, String(process.pid), { flag: 'wx' })
process.on('exit', () => rmSync(lock, { force: true }))
const command = process.env.SLOPWORKS_BUILDER
const store = command
  ? new Store(dir, commandBuilder(command, process.env.SLOPWORKS_BUILDER_KEY))
  : new Store(dir)
delete process.env.SLOPWORKS_BUILDER_KEY
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    for (const controller of store.active.values()) controller.abort('Runner stopped.')
    process.exit(0)
  })
if (demo) {
  for (const kind of ['cli', 'browser', 'game'] as const) {
    if (store.state.projects.some((p) => p.path === join(dir, kind))) continue
    console.log('Recording ' + kind + ' example…')
    await example(store, kind)
  }
} else await store.sample()
const wake = () =>
  void store.autonomy
    .tick()
    .catch((error) => console.warn('Autonomy scheduling failed.', error.message))
wake()
setInterval(wake, 5000).unref()
serve({ fetch: api(store, port).fetch, port, hostname: '127.0.0.1' }, () =>
  console.log('Slopworks → http://127.0.0.1:' + port),
)
