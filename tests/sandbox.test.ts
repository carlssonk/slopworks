import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose'
import { github, type GitHubConfig } from '../cloud/github.ts'
import { JobSandbox } from '../cloud/sandbox.ts'
import type { DurableObjectState } from '@cloudflare/workers-types'

test('Cloudflare dispatch scopes GitHub App access and isolates model and publisher credentials', async (t) => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (url, options) => {
    const auth = new Headers(options!.headers).get('authorization')!
    await jwtVerify(auth.slice(7), publicKey, { issuer: '42' })
    if (url === 'https://api.github.com/repos/other/project/installation')
      return new Response(null, { status: 404 })
    if (url === 'https://api.github.com/repos/test/trails/installation')
      return Response.json({ id: 123 })
    assert.equal(url, 'https://api.github.com/app/installations/123/access_tokens')
    const { repositories, permissions } = JSON.parse(options!.body as string)
    assert.deepEqual(repositories, ['trails'])
    return Response.json({ token: 'repo-' + permissions.contents })
  }
  const launched: Record<string, string>[] = []
  const alarms: number[] = []
  const timeouts: number[] = []
  const env: GitHubConfig = {
    GITHUB_APP_ID: '42',
    GITHUB_APP_KEY: await exportPKCS8(privateKey),
    CODEX_API_KEY: 'managed',
    ACCESS_CLIENT_ID: 'id',
    ACCESS_CLIENT_SECRET: 'access',
    SLOPWORKS_URL: 'https://demo.example.com',
    CONTROL_REPO: '',
    READ_TOKEN: '',
    DISPATCH_TOKEN: '',
    SANDBOX: {
      getByName: () => ({
        fetch: async (url: string, opts: RequestInit) =>
          new JobSandbox({
            storage: { setAlarm: (value: number) => alarms.push(value) },
            container: {
              images: { job: 'image' },
              setInactivityTimeout: async (ms: number) => timeouts.push(ms),
              start: ({ env }: { env: Record<string, string> }) => launched.push(env),
            },
          } as unknown as DurableObjectState).fetch(new Request(url, opts)),
      }),
    } as unknown as GitHubConfig['SANDBOX'],
  }
  const source = github(env)
  const job = {
    run: 'test',
    id: crypto.randomUUID(),
    role: 'build' as const,
    claimed: false,
    deadline: Date.now() + 10000,
  }
  await assert.rejects(source.dispatch(job, 'other/project', true, 'token'), /installation.*404/)
  await source.dispatch(job, 'test/trails', true, 'one')
  await source.dispatch({ ...job, role: 'publish' }, 'test/trails', false, 'two')
  await source.dispatch(job, 'test/trails', false, 'three')
  assert.deepEqual(
    launched.map((e) => e.PROJECT_TOKEN),
    ['repo-read', 'repo-write', 'repo-read'],
  )
  assert.deepEqual(
    launched.map((e) => e.RUNNER_SECRET),
    ['one', 'two', 'three'],
  )
  assert.deepEqual(
    launched.map((e) => e.CODEX_API_KEY),
    [undefined, undefined, 'managed'],
  )
  assert.ok(launched.every((e) => !e.GITHUB_APP_KEY))
  assert.equal(alarms[0], job.deadline + 30000)
  assert.equal(timeouts.length, 3)
  assert.ok(timeouts.every((ms) => ms > 30000 && ms <= 40000))
})

test('a recreated sandbox keeps its existing deadline and destroys a running job at the alarm', async () => {
  const stop = Date.now() + 120000
  let pending: Promise<void> | undefined
  let alive = 0
  let destroyed = false
  const sandbox = new JobSandbox({
    blockConcurrencyWhile: (fn: () => Promise<void>) => (pending = fn()),
    storage: { getAlarm: async () => stop },
    container: {
      running: true,
      setInactivityTimeout: async (ms: number) => (alive = ms),
      destroy: async () => (destroyed = true),
    },
  } as unknown as DurableObjectState)
  await pending
  assert.ok(alive > 110000 && alive <= 120000)
  await sandbox.alarm()
  assert.equal(destroyed, true)
})

test('GitHub App discovery uses metadata-only tokens, spans pages, and ignores stale PROJECTS', async (t) => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  const env = {
    GITHUB_APP_ID: '42',
    GITHUB_APP_KEY: await exportPKCS8(privateKey),
    PROJECTS: 'legacy/list',
    CONTROL_REPO: 'Admin/Control',
    READ_TOKEN: '',
    DISPATCH_TOKEN: '',
  }
  globalThis.fetch = async (url, options) => {
    const auth = new Headers(options!.headers).get('authorization')!
    const { pathname, searchParams } = new URL(String(url))
    const page = Number(searchParams.get('page'))
    if (pathname === '/installation/repositories') {
      assert.equal(searchParams.get('per_page'), '100')
      if (auth === 'Bearer metadata-2')
        return Response.json({
          total_count: 2,
          repositories: [{ full_name: 'Bob/site' }, { full_name: 'admin/control' }],
        })
      assert.equal(auth, 'Bearer metadata-1')
      assert.ok(page === 1 || page === 2)
      return Response.json({
        total_count: 101,
        repositories:
          page === 1
            ? Array.from({ length: 100 }, (_, i) => ({ full_name: 'Alice/project-' + i }))
            : [{ full_name: 'Alice/new' }],
      })
    }
    await jwtVerify(auth.slice(7), publicKey, { issuer: '42' })
    if (pathname === '/app/installations') {
      if (page === 1)
        return Response.json([
          { id: 1 },
          ...Array.from({ length: 99 }, (_, i) => ({ id: i + 10, suspended_at: 'today' })),
        ])
      assert.equal(page, 2)
      return Response.json([{ id: 2 }])
    }
    if (pathname === '/repos/Alice/new/installation') return new Response(null, { status: 404 })
    assert.match(pathname, /^\/app\/installations\/[12]\/access_tokens$/)
    assert.deepEqual(JSON.parse(options!.body as string), { permissions: { metadata: 'read' } })
    return Response.json({ token: 'metadata-' + pathname.split('/')[3] })
  }
  const source = github(env)
  const names = await source.repositories()
  assert.equal(names.length, 102)
  assert.ok(names.includes('Bob/site') && names.includes('Alice/new'))
  assert.ok(!names.includes('admin/control') && !names.includes('legacy/list'))
  await assert.rejects(source.inspect('Alice/new'), /404/)
  await assert.rejects(source.inspect('admin/control'), /valid project/)
  await assert.rejects(source.inspect('alice/../other'), /valid project/)
  const legacy = github({ ...env, GITHUB_APP_ID: undefined, GITHUB_APP_KEY: undefined })
  assert.deepEqual(await legacy.repositories(), ['legacy/list'])
  await assert.rejects(legacy.inspect('Bob/site'), /allowlist/)
})
