import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fork, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { DurableObjectState } from '@cloudflare/workers-types'
import { harness } from './cloud-harness.ts'
import { git } from '../server/git.ts'
import { rehearseProject, verify } from '../server/verify.ts'
import { read } from '../cloud/database.ts'
import { application } from '../cloud/app.ts'
import { JobSandbox } from '../cloud/sandbox.ts'
import { packageDownload } from '../cloud/registry.ts'
import { digest } from '../cloud/jobs.ts'
import { webHost } from '../cloud/web-host.ts'
import { contract } from '../server/contract.ts'
import type { Project } from '../src/model.ts'

test('package proxy allows only public npm tarball reads', () => {
  const base = 'https://registry.npmjs.org/'
  const path = '@vitejs/plugin-react/-/plugin-react-4.1.1.tgz'
  assert.ok(packageDownload(new Request(base + path)))
  assert.ok(packageDownload(new Request(base + 'react/-/react-19.2.0.tgz')))
  for (const url of [
    base + 'react',
    base + path + '?query=1',
    'https://example.com/' + path,
    base.replace('https', 'http') + path,
  ])
    assert.ok(!packageDownload(new Request(url)))
  assert.ok(!packageDownload(new Request(base + path, { method: 'POST' })))
})

test('runtime starts with no job credentials, no general egress and an alarm', async () => {
  const events: string[] = []
  const handler = {}
  const sandbox = new JobSandbox({
    exports: { PublicPackages: handler },
    storage: { setAlarm: () => events.push('alarm') },
    container: {
      images: { job: 'image' },
      interceptOutboundHttps: (domain: string, binding: object) => {
        assert.equal(binding, handler)
        events.push(domain)
      },
      start: (args: {
        env: Record<string, string>
        entrypoint: string[]
        enableInternet: boolean
      }) => {
        assert.equal(args.enableInternet, false)
        assert.deepEqual(Object.keys(args.env).sort(), ['NODE_EXTRA_CA_CERTS', 'RUNTIME_CONFIG'])
        assert.deepEqual(args.entrypoint, ['node', 'cloud/runtime.ts'])
        events.push('started')
      },
      setInactivityTimeout: () => events.push('timeout'),
    },
  } as unknown as DurableObjectState)
  const response = await sandbox.fetch(
    new Request('https://internal/runtime/start', {
      method: 'POST',
      body: JSON.stringify({
        config: { web: { port: 4173, path: '/' } },
        deadline: Date.now() + 60000,
        env: { PROJECT_TOKEN: 'unused' },
      }),
    }),
  )
  assert.equal(response.status, 202)
  assert.deepEqual(events, ['alarm', 'registry.npmjs.org', 'started', 'timeout'])
})

test('cloud verifier records a plain site and a separately installed and built server, then cleans up on failure', async (t) => {
  const h = await harness()
  t.after(h.close)
  const scratch = mkdtempSync(join(tmpdir(), 'slop-runtime-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  h.change()
  await h.api('reviews', { project, head: 'feature', goal: 'Change style', criteria: '' })
  const { state, save } = await read(h.db)
  const p = state.projects[0]
  if (p.runner?.kind !== 'browser') throw new Error('Expected browser app')
  const port = 30000 + Math.floor(Math.random() * 20000)
  p.runner.web = { port, path: '/' }
  p.runner.check = [
    'node',
    '-e',
    "console.log('project output');process.exit(require('node:fs').existsSync('build.cjs')?5:0)",
  ]
  const run = state.runs[0]
  const job = state.jobs[0]
  const secret = crypto.randomUUID()
  job.digest = await digest(secret)
  job.claimed = true
  run.status = 'verifying'
  await save()
  assert.ok(
    !contract.safeParse({
      ...contract.parse({
        name: 'A',
        entry: 'index.html',
        visible: ['h1'],
        editable: ['index.html'],
      }),
      runner: { ...p.runner, web: { port: 8080, path: '//other' } },
    }).success,
  )
  const app = application({
    authenticate: async () => 'sandbox',
    source: {
      backend: 'Sandbox',
      branches: async () => [],
      resolve: async () => h.head(),
      repositories: async () => [],
      inspect: async () => {
        throw new Error()
      },
      head: async () => h.head(),
      dispatch: async () => {
        throw new Error()
      },
    },
  })
  const guests = new Map<string, { proc: ChildProcess; url: string }>()
  async function stop(key: string) {
    const guest = guests.get(key)
    if (!guest) return
    guests.delete(key)
    const done = once(guest.proc, 'exit')
    guest.proc.kill()
    await done
  }
  t.after(async () => {
    for (const key of guests.keys()) await stop(key)
  })
  const ids = new Set<string>()
  const SANDBOX = {
    getByName: (key: string) => ({
      async fetch(url: string, opts: RequestInit) {
        const path = new URL(url).pathname
        assert.ok(!opts.headers)
        if (path === '/runtime/start') {
          assert.ok(!ids.has(key))
          ids.add(key)
          const { config } = JSON.parse(opts.body as string)
          const proc = fork('cloud/runtime.ts', [], {
            execArgv: [],
            env: {
              PATH: process.env.PATH,
              TMPDIR: scratch,
              RUNTIME_CONFIG: JSON.stringify(config),
            },
          })
          const [address] = await once(proc, 'message')
          guests.set(key, { proc, url: 'http://127.0.0.1:' + address.port })
          return new Response(null, { status: 202 })
        }
        if (path === '/runtime/stop') {
          await stop(key)
          return new Response(null, { status: 204 })
        }
        return fetch(guests.get(key)!.url + path, { ...opts, duplex: 'half' } as RequestInit)
      },
    }),
  }
  const send = async (
    step: string,
    method = 'POST',
    data?: object | Buffer,
    token: string = secret,
  ) => {
    const body = Buffer.isBuffer(data)
      ? new Uint8Array(data)
      : data
        ? JSON.stringify(data)
        : undefined
    return app.request(
      '/jobs/' + job.id + '/' + step,
      {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          'content-length': String(
            body ? (typeof body === 'string' ? Buffer.byteLength(body) : body.length) : 0,
          ),
        },
        body,
      },
      { DB: h.db, MEDIA: h.media, SANDBOX },
    )
  }
  assert.equal((await send('runtime-start', 'POST', {}, 'wrong')).status, 400)
  assert.equal((await send('runtime-init', 'PUT', Buffer.from('x'))).status, 400)
  const call = async (step: string, method?: string, body?: object | Buffer) => {
    const res = await send(step, method, body)
    if (!res.ok) assert.fail(step + ' ' + res.status + ' ' + (await res.text()).slice(0, 200))
    return res
  }
  const local: Project = { ...p, path: h.repo }
  const signal = new AbortController().signal
  const host = webHost(local, call, signal)
  await rehearseProject(local, run.base, signal, { host })
  assert.equal(guests.size, 0)
  const next = await read(h.db)
  next.state.runs[0].status = 'verifying'
  await next.save()
  const write = (file: string, data: string) => writeFileSync(join(h.repo, file), data)
  const commit = () => {
    git(h.repo, 'add', '-A')
    git(
      h.repo,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'test',
    )
    return git(h.repo, 'rev-parse', 'HEAD')
  }
  mkdirSync(join(h.repo, 'theme'))
  write('theme/package.json', JSON.stringify({ name: 'theme', version: '1.0.0', main: 'index.js' }))
  write('theme/index.js', 'module.exports="body{background:#ffdfa9}"')
  write(
    'package.json',
    JSON.stringify({
      name: 'fixture',
      private: true,
      dependencies: { theme: 'file:theme' },
      scripts: { postinstall: 'exit 1', build: 'node build.cjs' },
    }),
  )
  write(
    'build.cjs',
    `
 const fs=require('node:fs')
 if(process.env.PROJECT_TOKEN||process.env.RUNNER_SECRET||fs.existsSync('.env'))process.exit(1)
 fs.mkdirSync('dist')
 fs.writeFileSync('dist/index.html',fs.readFileSync('index.html','utf8')+'<link rel="stylesheet" href="/theme.css">')
 fs.writeFileSync('dist/theme.css',require('theme'))
 `,
  )
  write('.env', 'fixture-only')
  run.candidate = commit()
  await assert.rejects(
    host(run.candidate, async () => assert.fail()),
    /Commit package-lock/,
  )
  assert.equal(guests.size, 0)
  execFileSync(
    'npm',
    ['install', '--package-lock-only', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: h.repo, env: { PATH: process.env.PATH, HOME: scratch } },
  )
  run.candidate = commit()
  const checks = await verify(local, run, scratch, signal, host)
  assert.match(checks.join(' '), /Before · Project checks passed · App server ready/)
  assert.match(
    checks.join(' '),
    /After · npm install passed · Build passed · Project checks exited 5 · App server ready/,
  )
  const observed = run.verification!.observations.find((row) =>
    row.label.startsWith('Project checks · '),
  )!
  assert.equal(observed.before?.exit, 0)
  assert.equal(observed.after?.exit, 5)
  assert.equal(observed.after?.detail, 'project output')
  for (const view of ['desktop', 'mobile']) {
    assert.ok(statSync(join(scratch, view + '-after.webm')).size)
    assert.ok(
      !readFileSync(join(scratch, view + '-after.png')).equals(
        readFileSync(join(scratch, view + '-before.png')),
      ),
    )
  }
  assert.equal(ids.size, 4)
  assert.equal(guests.size, 0)
  assert.equal((await read(h.db)).state.jobs[0].runtime, undefined)
  assert.equal(h.head(), run.base)
})
