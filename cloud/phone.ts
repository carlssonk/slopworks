import { ownerSession, type OwnerAccess } from './access.ts'
import { phoneAsset, phoneOperation } from '../server/phone-routes.ts'

type Service = { fetch(input: string, init: RequestInit): Promise<Response> }
type Env = OwnerAccess & { SLOPWORKS_URL: string; MAC: Service; ASSETS: Service }

function reply(response: Response) {
  const headers = new Headers()
  for (const key of [
    'content-type',
    'content-range',
    'accept-ranges',
    'etag',
    'x-slopworks-access',
  ]) {
    const value = response.headers.get(key)
    if (value) headers.set(key, value)
  }
  headers.set('X-Slopworks-Feed', 'mac')
  headers.set('Cache-Control', 'private, no-store')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  headers.set(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  )
  return new Response(response.body, { status: response.status, headers })
}

function problem(status: number, error: string, access?: string) {
  return reply(
    Response.json({ error }, { status, headers: access ? { 'X-Slopworks-Access': access } : {} }),
  )
}

// This route runs alongside the hosted GitHub app. It has no database, job
// credentials or public URL for the Mac. Assets still work when the Mac sleeps.
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url)
    const { method } = req
    if (
      url.protocol !== 'https:' ||
      url.origin !== env.SLOPWORKS_URL ||
      !(url.pathname === '/mac' || url.pathname.startsWith('/mac/'))
    )
      return problem(404, 'Unknown address.')
    if (!(await ownerSession(req, env))) return problem(403, 'Owner sign-in required.', 'required')
    if (url.pathname === '/mac') return Response.redirect(url.origin + '/mac/', 308)
    const path = url.pathname.slice('/mac'.length)
    const read = method === 'GET' || method === 'HEAD'
    if (read && phoneAsset(path)) {
      const file = path === '/' ? '/index.html' : path
      return reply(await env.ASSETS.fetch(url.origin + file, { method, redirect: 'manual' }))
    }
    if (!phoneOperation(method, path)) return problem(403, 'Use the Mac to manage Slopworks.')
    if (
      !read &&
      (req.headers.get('origin') !== url.origin ||
        req.headers.get('content-type') !== 'application/json')
    )
      return problem(403, 'Same-origin JSON required.')

    // Route only to the bound VPC service. Discard client cookies, proxy
    // headers and credentials. The Mac independently verifies the assertion.
    const headers = new Headers({
      'cf-access-jwt-assertion': req.headers.get('cf-access-jwt-assertion')!,
      'x-forwarded-proto': 'https',
    })
    for (const name of ['user-agent', 'range', 'if-none-match', 'origin', 'content-type']) {
      const value = req.headers.get(name)
      if (value) headers.set(name, value)
    }
    try {
      const response = await env.MAC.fetch('http://' + url.host + path, {
        method,
        headers,
        body: req.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      })
      if (
        response.status < 500 &&
        (response.status < 300 || response.status === 304 || response.status >= 400)
      )
        return reply(response)
      await response.body?.cancel()
    } catch {
      // A disconnected tunnel can throw or return a gateway error. A failed
      // write may have reached the Mac already, so never replay it here.
    }
    return problem(503, 'Cannot reach the Mac.', 'offline')
  },
}
