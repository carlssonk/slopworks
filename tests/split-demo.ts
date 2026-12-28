import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { fixture, goal } from './split-fixture.ts'

// Deliberately mismatch the initial renderer so the correction is visible.
const { store, project } = fixture({ broken: true, delay: 2500 })
project.name = 'North Coast · Scripted Split demo'
store.save()
const port = Number(process.env.PORT ?? 4330)
const app = api(store, port)
serve(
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
        const allowed =
          path === '/api/runs'
            ? body?.mode === 'split' && body.project === project.id
            : /^\/api\/runs\/[a-f0-9-]+$/.test(path) &&
              ['approve', 'reject', 'cancel', 'retry', 'dismiss'].includes(body?.action)
        if (!allowed)
          return Response.json(
            { error: 'This scripted demo only supports Split on North Coast.' },
            { status: 400 },
          )
      }
      return app.fetch(req)
    },
  },
  () =>
    console.log('Open http://127.0.0.1:' + port + ' and choose New objective → Split.\n' + goal),
)
