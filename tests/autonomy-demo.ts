import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { rmSync } from 'node:fs'
import { api } from '../server/api.ts'
import type { Builder } from '../server/builder.ts'
import { blob } from '../server/git.ts'
import { fixture, goal, fix } from './autonomy-fixture.ts'

// Keep every exercise inside one short-lived repository. Script the provider
// replies only. Git, scheduling, source validation and all checks are real.
export function northCoast(port = 0) {
  const { store, p, root, builder } = fixture({ delay: 500 })
  p.name = 'North Coast · Scripted Autonomy demo'
  store.state.parallel = 2
  const toggle = "const toggle = document.querySelector('#rain')"
  const label = {
    ...fix,
    file: 'index.html',
    quote: toggle,
    goal: 'Show the next action on the weather button.',
    evidence: 'When rain is active the control still reads Rain.',
    benefit: 'The button can explain how to restore a clear sky.',
    test: 'Choosing Rain changes its label to Clear. Choose Clear to restore Rain.',
    confidence: 2,
  }
  const scripted: Builder = async (...args) => {
    const [project, run, start] = args
    const html = () => blob(project.path, start, 'index.html').toString()
    if (run.idea?.quote === toggle)
      return {
        'index.html': html().replace(
          'function apply(mode){',
          "function apply(mode){\n  toggle.textContent=mode==='rain'?'Clear':'Rain'",
        ),
      }
    return builder(...args)
  }
  scripted.ask = async (prompt, signal) => {
    if (prompt.startsWith('Discover')) {
      const ideas = JSON.parse(await builder.ask!(prompt, signal))
      if (!ideas.length) return '[]'
      return JSON.stringify([label, fix])
    }
    if (prompt.includes(label.test) || prompt.includes('toggle.textContent=mode==='))
      return JSON.stringify([
        { click: '#rain' },
        { test: 1, text: 'Clear', within: '#rain' },
        { click: '#rain' },
        { test: 1, text: 'Rain', within: '#rain' },
      ])
    return builder.ask!(prompt, signal)
  }
  store.builder = scripted
  store.save()
  let app: ReturnType<typeof api>
  const timer = setInterval(() => void store.autonomy.tick(), 5000).unref()
  const server = serve(
    {
      port,
      hostname: '127.0.0.1',
      fetch: async (req) => {
        if (req.method === 'POST') {
          const path = new URL(req.url).pathname
          const body = await req
            .clone()
            .json()
            .catch(() => null)
          if (
            path !== '/api/autonomy' &&
            path !== '/api/projects/' + p.id + '/ideas' &&
            path !== '/api/projects/' + p.id + '/memory' &&
            !/^\/api\/runs\/[a-f0-9-]+\/outcome$/.test(path) &&
            !(
              /^\/api\/runs\/[a-f0-9-]+$/.test(path) &&
              ['approve', 'reject', 'cancel', 'dismiss'].includes(body?.action)
            )
          )
            return Response.json(
              {
                error:
                  'This demo supports Autonomy, Ideas, project memory and review decisions on the disposable project.',
              },
              { status: 400 },
            )
        }
        return app.fetch(req)
      },
    },
    (address) => {
      app = api(store, address.port)
    },
  )
  server.once('close', () => clearInterval(timer))
  return { server, store, root }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { root, server } = northCoast(Number(process.env.PORT ?? 4332))
  process.on('exit', () => rmSync(root, { recursive: true, force: true }))
  for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => process.exit())
  server.once('listening', () => {
    const address = server.address()
    if (address && typeof address !== 'string')
      console.log(
        'Open http://127.0.0.1:' + address.port + ' and choose New task → Explore.\n' + goal,
      )
  })
}
