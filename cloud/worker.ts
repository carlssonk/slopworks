import { WorkerEntrypoint } from 'cloudflare:workers'
import { packageDownload } from './registry.ts'

import type {
  Request as WorkerRequest,
  Response as WorkerResponse,
} from '@cloudflare/workers-types'
import { ownerSession, type OwnerAccess } from './access.ts'
import { application, type Bindings } from './app.ts'
import { github, type GitHubConfig } from './github.ts'

export { JobSandbox } from './sandbox.ts'
type Env = Bindings &
  GitHubConfig &
  OwnerAccess & {
    BUILD_SECRET: string
    PUBLISH_SECRET: string
  }
function matches(header: string | null, secret: string) {
  if (!header || !secret || secret.length < 32) return false
  const encode = new TextEncoder()
  const a = encode.encode(header),
    b = encode.encode('Bearer ' + secret)
  if (a.length !== b.length) return false
  return (
    crypto.subtle as SubtleCrypto & { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }
  ).timingSafeEqual(a, b)
}
async function identity(req: Request, env: Env) {
  if (new URL(req.url).pathname.startsWith('/jobs/')) {
    const token = req.headers.get('authorization')
    if (env.SANDBOX && /^Bearer [a-f0-9]{64}$/.test(token ?? '')) return 'sandbox' as const
    if (env.BUILD_SECRET === env.PUBLISH_SECRET) return
    if (matches(token, env.BUILD_SECRET)) return 'build' as const
    if (matches(token, env.PUBLISH_SECRET)) return 'publish' as const
    return
  }
  return (await ownerSession(req, env)) ? ('owner' as const) : undefined
}
export default {
  async scheduled(_event: unknown, env: Env) {
    await application({ source: github(env), authenticate: (r) => identity(r, env) }).tick(env)
  },
  fetch(req: Request, env: Env) {
    return application({ source: github(env), authenticate: (r) => identity(r, env) }).fetch(
      req,
      env,
    )
  },
}

// This entrypoint runs in workerd, whose stream types differ from the DOM.
declare const fetch: typeof import('@cloudflare/workers-types').fetch
declare const Response: typeof WorkerResponse

export class PublicPackages extends WorkerEntrypoint {
  override async fetch(req: WorkerRequest): Promise<WorkerResponse> {
    return packageDownload(req)
      ? fetch(req.url, { redirect: 'manual' })
      : new Response(null, { status: 403 })
  }
}
