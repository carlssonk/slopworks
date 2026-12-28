import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { fixture, goal } from './autonomy-fixture.ts'

const { store, p } = fixture({ delay: 1400 })
p.name = 'North Coast · Scripted Autonomy demo'
store.save()
const port = Number(process.env.PORT ?? 4332)
const app = api(store, port)
setInterval(() => void store.autonomy.tick(), 5000).unref()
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
        if (
          path !== '/api/autonomy' &&
          !(
            /^\/api\/runs\/[a-f0-9-]+$/.test(path) &&
            ['approve', 'reject', 'cancel', 'dismiss'].includes(body?.action)
          )
        )
          return Response.json(
            {
              error: 'This demo supports Autonomy and review decisions on the disposable project.',
            },
            { status: 400 },
          )
      }
      return app.fetch(req)
    },
  },
  () => console.log('Open http://127.0.0.1:' + port + ' and choose Agents → Autonomy.\n' + goal),
)
