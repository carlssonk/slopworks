import { importPKCS8, SignJWT } from 'jose'

export interface AppConfig {
  GITHUB_APP_ID?: string
  GITHUB_APP_KEY?: string
}

async function appJwt(env: AppConfig) {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_KEY)
    throw new Error('Configure the GitHub App credentials.')
  const key = await importPKCS8(env.GITHUB_APP_KEY, 'RS256')
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuedAt(now - 60)
    .setIssuer(env.GITHUB_APP_ID)
    .setExpirationTime(now + 300)
    .sign(key)
}

async function request(token: string, path: string, body?: object) {
  const res = await fetch('https://api.github.com/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': 'Slopworks',
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok)
    throw new Error(
      'Check the GitHub App installation and repository permissions (' + res.status + ').',
    )
  return res.json()
}

async function issue(jwt: string, id: number, scope: object) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid GitHub App installation.')
  const { token } = await request(jwt, 'app/installations/' + id + '/access_tokens', scope)
  if (typeof token !== 'string' || !token) throw new Error('Missing GitHub App token.')
  return token
}

// The discovery token can list metadata across one installation. It is never
// used for repository contents, sent to the browser or handed to a job.
export async function installedRepositories(env: AppConfig) {
  const jwt = await appJwt(env)
  const names = new Set<string>()
  for (let page = 1; ; page++) {
    const installations: { id: number; suspended_at?: string | null }[] = await request(
      jwt,
      'app/installations?per_page=100&page=' + page,
    )
    for (const installation of installations) {
      if (installation.suspended_at) continue
      const token = await issue(jwt, installation.id, { permissions: { metadata: 'read' } })
      for (let n = 1; ; n++) {
        const {
          repositories,
          total_count,
        }: { repositories: { full_name: string }[]; total_count: number } = await request(
          token,
          'installation/repositories?per_page=100&page=' + n,
        )
        for (const repo of repositories) names.add(repo.full_name)
        if (!repositories.length || n * 100 >= total_count) break
      }
    }
    if (installations.length < 100) break
  }
  return [...names]
}

// Resolve and scope content access again for each request. The picker is not
// an authorization check and previously connected repositories can be revoked.
export async function installationToken(env: AppConfig, repo: string, write: boolean) {
  const jwt = await appJwt(env)
  const { id, suspended_at } = await request(jwt, 'repos/' + repo + '/installation')
  if (suspended_at) throw new Error('GitHub App installation suspended.')
  return issue(jwt, id, {
    repositories: [repo.split('/')[1]],
    permissions: { contents: write ? 'write' : 'read' },
  })
}
