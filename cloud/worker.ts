import { createRemoteJWKSet, jwtVerify } from 'jose'
import { application, type Bindings } from './app.ts'
import { github, type GitHubConfig } from './github.ts'

type Env = Bindings &
  GitHubConfig & {
    ACCESS_TEAM: string
    ACCESS_AUD: string
    OWNER_EMAIL: string
    BUILD_SECRET: string
    PUBLISH_SECRET: string
  }
const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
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
export async function identity(req: Request, env: Env) {
  if (new URL(req.url).pathname.startsWith('/jobs/')) {
    const token = req.headers.get('authorization')
    if (env.BUILD_SECRET === env.PUBLISH_SECRET) return
    if (matches(token, env.BUILD_SECRET)) return 'build' as const
    if (matches(token, env.PUBLISH_SECRET)) return 'publish' as const
    return
  }
  const token = req.headers.get('cf-access-jwt-assertion')
  if (
    !token ||
    !env.ACCESS_AUD ||
    !env.OWNER_EMAIL ||
    !env.ACCESS_TEAM ||
    !/^[a-z0-9-]+$/.test(env.ACCESS_TEAM)
  )
    return
  const issuer = 'https://' + env.ACCESS_TEAM + '.cloudflareaccess.com'
  if (!keys.has(issuer))
    keys.set(issuer, createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs')))
  try {
    const { payload } = await jwtVerify(token, keys.get(issuer)!, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'email'],
    })
    if (
      typeof payload.email === 'string' &&
      payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase()
    )
      return 'owner' as const
  } catch {
    return
  }
}
export default {
  fetch(req: Request, env: Env) {
    return application({ source: github(env), authenticate: (r) => identity(r, env) }).fetch(
      req,
      env,
    )
  },
}
