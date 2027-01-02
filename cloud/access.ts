import { createRemoteJWKSet, jwtVerify } from 'jose'

export type OwnerAccess = {
  ACCESS_TEAM: string
  ACCESS_AUD: string
  OWNER_EMAIL: string
}

const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

// The Access proxy identifies the user. Each origin verifies the signed
// assertion independently, including the exact application and owner.
export async function ownerSession(req: Request, env: OwnerAccess) {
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
  let key = keys.get(issuer)
  if (!key) {
    key = createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
    keys.set(issuer, key)
  }
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'email'],
    })
    if (
      typeof payload.exp === 'number' &&
      typeof payload.email === 'string' &&
      payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase()
    )
      return { expires: payload.exp * 1000 }
  } catch {
    // Invalid or expired credentials leave the request unauthenticated.
  }
  return undefined
}
