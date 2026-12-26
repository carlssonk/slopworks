// Local-only stand-ins for Access, GitHub and Codex. The deployed Worker has
// no test login, test endpoints, or alternative authorization path.
import { Miniflare, convertV4MiniflareOptions, Response as Reply } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { cpSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join, extname } from 'node:path'
import { tmpdir } from 'node:os'
import { blob, git } from '../server/git.ts'
import { examples } from '../server/examples.ts'
import { executeJob } from '../cloud/runner.ts'
import type { Role } from '../cloud/protocol.ts'
import type { State } from '../src/model.ts'

export async function harness() {
  const root = mkdtempSync(join(tmpdir(), 'slopworks-remote-'))
  const repo = join(root, 'repo'),
    remote = join(root, 'remote.git')
  cpSync('examples/browser', repo, { recursive: true })
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  git(root, 'clone', '--bare', repo, remote)
  const head = () => git(remote, 'rev-parse', 'main')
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
  const test = { auto: false, images: 0 }
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      modules: true,
      scriptPath: '.slopworks-cloud/bundle/worker.js',
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['fetch_redirect_error'],
      d1Databases: ['DB'],
      r2Buckets: ['MEDIA'],
      bindings: {
        ACCESS_TEAM: 'test',
        ACCESS_AUD: 'test',
        OWNER_EMAIL: 'owner@example.com',
        BUILD_SECRET: secrets.build,
        PUBLISH_SECRET: secrets.publish,
        READ_TOKEN: 'read',
        DISPATCH_TOKEN: 'actions',
        CONTROL_REPO: 'test/slopworks',
        PROJECTS: 'test/trails',
      },
      serviceBindings: {
        ASSETS: async (req) => {
          const path = new URL(req.url).pathname
          const file = path === '/' ? '/index.html' : path
          const type = (
            {
              '.html': 'text/html',
              '.js': 'text/javascript',
              '.css': 'text/css',
              '.woff2': 'font/woff2',
              '.svg': 'image/svg+xml',
            } as Record<string, string>
          )[extname(file)]
          if (!type || !/^\/(assets\/)?[\w.-]+$/.test(file)) return new Reply(null, { status: 404 })
          try {
            return new Reply(readFileSync('dist' + file), { headers: { 'Content-Type': type } })
          } catch {
            return new Reply(null, { status: 404 })
          }
        },
      },
      outboundService: async (req) => {
        const url = new URL(req.url)
        if (req.url === issuer + '/cdn-cgi/access/certs')
          return Reply.json({ keys: [{ ...jwk, kid: '1' }] })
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
        if (url.pathname === '/repos/test/trails') return Reply.json({ default_branch: 'main' })
        if (url.pathname === '/repos/test/trails/commits/main') return Reply.json({ sha: head() })
        if (url.pathname === '/repos/test/trails/contents/.slopworks/project.yaml')
          return Reply.json({
            content: blob(remote, head(), '.slopworks/project.yaml').toString('base64'),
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
      builder: async (p, run, start, signal, image) => {
        signal.throwIfAborted()
        if (image && readFileSync(image).length) test.images++
        const { file, addition } = examples.browser
        return {
          [file]:
            blob(p.path, start, file).toString() +
            (run.parent ? '<style>li:first-child{background:#ffcb98}</style>' : addition),
        }
      },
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
  async function seed() {
    const project = await api('projects', { path: 'test/trails' })
    await api('runs', {
      project: project.id,
      goal: examples.browser.goal,
      criteria: examples.browser.criteria,
    })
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
    work,
    jobs,
    secrets,
    url,
    jwt,
    db,
  }
}
