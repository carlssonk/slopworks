// Entrypoint of a disposable, uncredentialed Cloudflare container. The job
// runner and Playwright never execute a package manager or a project script.
import { errorMessage } from '../src/errors.ts'
import { createServer, type IncomingMessage } from 'node:http'
import { runtimeConfig, appRequest } from '../server/contract.ts'
import { runtime } from '../server/web-runtime.ts'

const controller = new AbortController()
const config = runtimeConfig.parse(JSON.parse(process.env.RUNTIME_CONFIG ?? 'null'))
const app = runtime(config, controller.signal)
process.once('SIGTERM', () => {
  controller.abort()
  app.close()
  process.exit(0)
})
async function read(req: IncomingMessage, max: number) {
  const chunks: Buffer[] = []
  let total = 0
  for await (const part of req) {
    if (!Buffer.isBuffer(part) || (total += part.length) > max)
      throw new Error('Request too large.')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
const control = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json')
  try {
    const { phase } = app.status()
    if (req.url === '/runtime/init' && req.method === 'PUT' && phase === 'waiting') {
      app.receiving()
      const data = await read(req, 64 * 1024 * 1024)
      void app.prepare(data).catch(app.fail)
    } else if (req.url === '/runtime/request' && req.method === 'POST' && phase === 'ready') {
      const body = await read(req, 2 * 1024 * 1024)
      res.end(JSON.stringify(await app.request(appRequest.parse(JSON.parse(body.toString())))))
      return
    } else if (req.url !== '/runtime/status' || req.method !== 'GET') {
      res.writeHead(400).end()
      return
    }
    res.end(JSON.stringify(app.status()))
  } catch (e) {
    res.end(JSON.stringify({ error: errorMessage(e).slice(-400) }))
  }
})
// A forked test guest binds a private ephemeral port.
if (process.send) control.listen(0, '127.0.0.1', () => process.send!(control.address()))
else control.listen(8080, '0.0.0.0')
