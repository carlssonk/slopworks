import { serve } from '@hono/node-server'
import { studioPreview } from './cloud-studio-preview.ts'
import { harness } from './cloud-harness.ts'

const h = await harness()
console.log('Recording the local cloud preview…')
const controller = new AbortController()
const studio = process.argv.includes('--studio')
  ? await studioPreview(h, controller.signal)
  : undefined
if (studio) {
  await h.api('runs', {
    project: studio.project.id,
    goal: 'Highlight newly logged hikes',
    criteria: '',
    mode: 'studio',
  })
  await h.work()
} else await h.seed()
h.test.auto = true
const port = Number(process.env.PORT ?? (studio ? 4320 : 4319))
const origin = 'http://127.0.0.1:' + port
const server = serve(
  {
    hostname: '127.0.0.1',
    port,
    fetch: async (req) => {
      const url = new URL(req.url)
      if (
        url.origin !== origin ||
        url.pathname.startsWith('/jobs/') ||
        (!['GET', 'HEAD'].includes(req.method) && req.headers.get('origin') !== origin)
      )
        return new Response('Loopback only', { status: 403 })
      const headers = new Headers({
        'accept-encoding': 'identity',
        'cf-access-jwt-assertion': h.jwt,
        origin: h.url,
      })
      for (const name of ['content-type', 'range']) {
        const value = req.headers.get(name)
        if (value) headers.set(name, value)
      }
      const response = await fetch(h.url + url.pathname, {
        method: req.method,
        headers,
        body: req.body ? await req.arrayBuffer() : undefined,
        redirect: 'manual',
      })
      if (url.pathname === '/api/state' && response.ok) {
        const state = await response.json()
        state.preview = true
        for (const run of state.runs) run.provider = 'Sample'
        return Response.json(state, { headers: { 'Cache-Control': 'no-store' } })
      }
      const clean = new Headers(response.headers)
      for (const name of ['content-encoding', 'content-length', 'transfer-encoding'])
        clean.delete(name)
      return new Response(response.body, { status: response.status, headers: clean })
    },
  },
  () => console.log('Slopworks · local cloud preview → ' + origin),
)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    server.close()
    controller.abort()
    await studio?.listening
    await h.close()
    process.exit()
  })
