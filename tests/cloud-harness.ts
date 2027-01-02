// Local-only stand-ins for Access and GitHub. The deployed Worker has
// no test login, test endpoints, or alternative authorization path.
import { Miniflare, convertV4MiniflareOptions, Response as Reply } from 'miniflare'
import { generateKeyPair, exportJWK, exportPKCS8, SignJWT } from 'jose'
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { blob, git } from '../server/git.ts'
import { examples } from '../server/examples.ts'
import { JobSandbox } from '../cloud/sandbox.ts'
import { executeJob } from '../cloud/runner.ts'
import type { Role } from '../cloud/protocol.ts'
import type { State } from '../src/model.ts'

type Context = ConstructorParameters<typeof JobSandbox>[0]
export function sandboxJob(stubs: {
  blockConcurrencyWhile?: Context['blockConcurrencyWhile']
  storage: Partial<Context['storage']>
  container: Partial<NonNullable<Context['container']>>
  exports?: { PublicPackages: Partial<Context['exports']['PublicPackages']> }
}) {
  return new JobSandbox(stubs as Context)
}

export const deployment = '0f0e0d0c-0b0a-4908-8706-050403020100'
export async function harness(app = false) {
  const root = mkdtempSync(join(tmpdir(), 'slopworks-remote-'))
  const repo = join(root, 'repo'),
    remote = join(root, 'remote.git')
  cpSync('examples/browser', repo, { recursive: true })
  const index = join(repo, 'index.html')
  writeFileSync(
    index,
    readFileSync(index, 'utf8').replace('<ul></ul>', '<ul><li>Sample entry</li></ul>'),
  )
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  git(root, 'clone', '--bare', repo, remote)
  const remotes = new Map([['test/trails', remote]])
  function remoteFor(path: string) {
    if (!remotes.has(path)) {
      const next = join(root, crypto.randomUUID() + '.git')
      git(root, 'clone', '--bare', repo, next)
      remotes.set(path, next)
    }
    return remotes.get(path)!
  }
  const head = (path = 'test/trails') => git(remoteFor(path), 'rev-parse', 'main')
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  const issuer = 'https://test.cloudflareaccess.com'
  const jwt = await new SignJWT({ email: 'owner@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: '1' })
    .setIssuer(issuer)
    .setAudience('test')
    .setExpirationTime('8h')
    .sign(privateKey)
  const secrets = { build: crypto.randomUUID(), publish: crypto.randomUUID() }
  const jobs: { job: string; role: Role }[] = []
  const pending: Promise<void>[] = []
  const test = {
    auto: false,
    repositories: ['test/trails', 'test/second', 'test/third'],
  }
  // Miniflare indexes asset names at startup. A later build replaces those
  // files, so serve the same snapshot for the lifetime of this preview.
  const assets = join(root, 'assets')
  cpSync('dist', assets, { recursive: true })
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      unsafeTriggerHandlers: true,
      port: 0,
      modules: true,
      scriptPath: '.slopworks-cloud/bundle/worker.js',
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['fetch_redirect_error'],
      d1Databases: ['DB'],
      r2Buckets: ['MEDIA'],
      bindings: {
        DEPLOY_ID: deployment,
        ACCESS_TEAM: 'test',
        ACCESS_AUD: 'test',
        OWNER_EMAIL: 'owner@example.com',
        BUILD_SECRET: secrets.build,
        PUBLISH_SECRET: secrets.publish,
        READ_TOKEN: 'read',
        DISPATCH_TOKEN: 'actions',
        CONTROL_REPO: 'test/slopworks',
        ...(app
          ? {
              GITHUB_APP_ID: '42',
              GITHUB_APP_KEY: await exportPKCS8(
                (await generateKeyPair('RS256', { extractable: true })).privateKey,
              ),
            }
          : { PROJECTS: test.repositories.join(',') }),
      },
      assets: {
        directory: assets,
        binding: 'ASSETS',
        run_worker_first: true,
        assetConfig: { html_handling: 'none' },
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
      },
      outboundService: async (req) => {
        const url = new URL(req.url)
        if (req.url === issuer + '/cdn-cgi/access/certs')
          return Reply.json({ keys: [{ ...jwk, kid: '1' }] })
        const repoName = url.pathname.split('/').slice(2, 4).join('/')
        if (app && url.hostname === 'api.github.com') {
          if (url.pathname === '/app/installations') return Reply.json([{ id: 78 }])
          if (url.pathname === '/app/installations/78/access_tokens') {
            const body = (await req.json()) as { permissions: { metadata?: string } }
            return Reply.json({ token: body.permissions.metadata ? 'metadata' : 'read' })
          }
          if (
            url.pathname === '/installation/repositories' &&
            req.headers.get('authorization') === 'Bearer metadata'
          )
            return Reply.json({
              total_count: test.repositories.length,
              repositories: test.repositories.map((full_name) => ({ full_name })),
            })
          if (url.pathname.endsWith('/installation'))
            return test.repositories.includes(repoName)
              ? Reply.json({ id: 78 })
              : new Reply(null, { status: 404 })
        }
        url.pathname = url.pathname.replace(/\/test\/(second|third)/, '/test/trails')
        if (url.hostname !== 'api.github.com') return new Reply(null, { status: 403 })
        if (
          url.pathname === '/repos/test/slopworks/actions/workflows/slopworks.yml/dispatches' &&
          req.headers.get('authorization') === 'Bearer actions'
        ) {
          const { inputs } = (await req.json()) as { inputs: (typeof jobs)[number] }
          jobs.push(inputs)
          if (test.auto)
            setTimeout(() => {
              pending.push(work(inputs).catch((e) => console.error(e.message)))
            }, 10)
          return new Reply(null, { status: 204 })
        }
        if (req.headers.get('authorization') !== 'Bearer read')
          return new Reply(null, { status: 403 })
        const remote = remoteFor(repoName)
        if (url.pathname === '/repos/test/trails') return Reply.json({ default_branch: 'main' })

        if (url.pathname === '/repos/test/trails/branches')
          return Reply.json(
            git(remote, 'for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/')
              .split('\n')
              .map((name) => ({ name })),
          )
        if (url.pathname.startsWith('/repos/test/trails/git/ref/heads/')) {
          const ref =
            'refs/' + decodeURIComponent(url.pathname.slice('/repos/test/trails/git/ref/'.length))
          try {
            return Reply.json({
              ref,
              object: {
                type: 'commit',
                sha: git(remote, 'rev-parse', '--verify', '--end-of-options', ref),
              },
            })
          } catch {
            return new Reply(null, { status: 404 })
          }
        }
        if (url.pathname.startsWith('/repos/test/trails/commits/')) {
          try {
            return Reply.json({
              sha: git(
                remote,
                'rev-parse',
                '--verify',
                '--end-of-options',
                decodeURIComponent(url.pathname.slice('/repos/test/trails/commits/'.length)),
              ),
            })
          } catch {
            return new Reply(null, { status: 404 })
          }
        }
        if (
          url.pathname === '/repos/test/trails/git/trees/' + head(repoName) &&
          url.search === '?recursive=1'
        )
          return Reply.json({
            tree: git(remote, 'ls-tree', '-r', '--name-only', head(repoName))
              .split('\n')
              .map((path) => ({
                path,
                mode: '100644',
                size: Number(git(remote, 'cat-file', '-s', head(repoName) + ':' + path)),
              })),
          })
        if (
          url.pathname.startsWith('/repos/test/trails/contents/') &&
          url.searchParams.get('ref') === head(repoName)
        )
          return Reply.json({
            content: blob(
              remote,
              head(repoName),
              url.pathname.slice('/repos/test/trails/contents/'.length),
            ).toString('base64'),
            encoding: 'base64',
          })
        return new Reply(null, { status: 404 })
      },
    }),
  )
  const close = async () => {
    await Promise.allSettled(pending)
    await mf.dispose()
    rmSync(root, { recursive: true, force: true })
  }
  const url = await mf.ready.then((u) => u.origin)
  const db = await mf.getD1Database('DB')
  await db.exec(
    readFileSync('cloud/migrations/0001_reviews.sql', 'utf8')
      .replace(/^--.*$/gm, '')
      .replace(/\n/g, ' ')
      .replaceAll(';', ';\n')
      .trim(),
  )

  async function work(input = jobs.at(-1)!) {
    return executeJob({
      url,
      secret: secrets[input.role],
      jobId: input.job,
      role: input.role,
      remote,
      remoteFor,
    })
  }
  async function request(path: string, body?: object) {
    const headers = {
      'cf-access-jwt-assertion': jwt,
      'Content-Type': 'application/json',
      Origin: url,
    }
    return fetch(url + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    })
  }
  async function api(path: string, body?: object) {
    const res = await request(path, body)
    if (!res.ok) throw new Error(path + ': ' + (await res.text()))
    return res.json()
  }
  const state = (): Promise<State> => api('state')

  function change(branch = 'feature', html = examples.browser.addition, repoPath = 'test/trails') {
    git(repo, 'checkout', '-B', branch, 'main')
    writeFileSync(index, readFileSync(index, 'utf8') + html)
    git(repo, 'add', '.')
    git(
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'External change',
    )
    git(repo, 'push', remoteFor(repoPath), 'HEAD:refs/heads/' + branch)
    const commit = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'checkout', 'main')
    return commit
  }
  async function seed() {
    const p = await api('projects', { path: 'test/trails' })
    change()
    await api('reviews', { project: p.id, head: 'feature', goal: examples.browser.goal })
    await work()
    return (await state()).runs[0]
  }
  return {
    test,
    close,
    request,
    api,
    seed,
    state,
    head,
    repo,
    remote,
    remoteFor,
    work,
    jobs,
    change,
    secrets,
    async wake() {
      const response = await mf.dispatchFetch(
        url + '/cdn-cgi/local/scheduled?cron=' + encodeURIComponent('* * * * *'),
      )
      if (!response.ok)
        throw Error('Wake failed ' + response.status + ' ' + (await response.text()).slice(0, 200))
      return response.text()
    },
    url,
    jwt,
    media: await mf.getR2Bucket('MEDIA'),
    db,
  }
}
