import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import { read } from '../cloud/database.ts'
import { checkSignedOut, redact, release, type Steps } from '../cloud/deploy.ts'
import { activityQuery, fence, holdQuery, releaseQuery } from '../cloud/hold.ts'
import { executeJob } from '../cloud/runner.ts'
import { deployment, harness } from './cloud-harness.ts'

type Harness = Awaited<ReturnType<typeof harness>>
const query = (h: Harness) => async (statements: string[]) =>
  (await h.db.batch<Record<string, unknown>>(statements.map((s) => h.db.prepare(s)))).at(-1)!
    .results
const until = (minutes: number) => Date.now() + minutes * 60000
const start = async (h: Harness, goal = 'Change the title') => {
  const { projects } = await h.state()
  const project = projects[0]?.id ?? (await h.api('projects', { path: 'test/trails' })).id
  const head = 'feature-' + crypto.randomUUID()
  h.change(head, '<style>body{color:red}</style><!--' + head + '-->')
  return (await h.api('reviews', { project, goal, head })) as { id: string }
}

test('a deployment lets running checks finish, holds new ones and resumes from the new Worker', async (t) => {
  const h = await harness()
  t.after(h.close)
  const first = await start(h)
  assert.equal(h.jobs.length, 1)
  const log: string[] = []
  let polls = 0
  let deployed = 0
  let second = ''
  await release({
    id: deployment,
    query: query(h),
    log: (m) => log.push(m),
    async deploy() {
      const { runs } = await h.state()
      assert.equal(runs.find((r) => r.id === first.id)?.status, 'review')
      assert.equal(runs.find((r) => r.id === second)?.status, 'queued')
      // The new version can start before its container image is available.
      await h.wake()
      assert.equal(h.jobs.length, 1)
      deployed++
    },
    async sleep() {
      polls++
      if (deployed) return void (await h.wake())
      if (polls === 1) {
        second = (await start(h, 'Change the heading')).id
        assert.equal(h.jobs.length, 1)
        const state = await h.state()
        assert.ok(state.updating! > Date.now())
        const inspected = await h.request('projects/' + state.projects[0].id + '/context', {})
        assert.notEqual(inspected.status, 202)
        await h.wake()
        assert.equal(h.jobs.length, 1)
        const browser = await chromium.launch()
        const page = await browser.newPage({
          extraHTTPHeaders: { 'cf-access-jwt-assertion': h.jwt },
        })
        try {
          await page.goto(h.url)
          await page.getByText('Queued · Slopworks is updating').first().waitFor({ timeout: 12000 })
        } finally {
          await browser.close()
        }
        // The job that was already running is unaffected.
        await h.work(h.jobs[0])
      }
    },
  })
  assert.equal(deployed, 1)
  assert.equal(h.jobs.length, 2)
  assert.equal((await h.state()).updating, undefined)
  assert.equal((await h.state()).runs.find((r) => r.id === second)?.status, 'verifying')
  assert.ok(log.includes('Waiting for 1 running job.'))
  assert.equal(log.at(-1), 'The new version is running. New jobs have resumed.')
})

test('a submission that read the state before the pause cannot start after it', async (t) => {
  const h = await harness()
  t.after(h.close)
  const stale = await read(h.db)
  stale.state.jobs.push({ id: 'late', run: 'late', role: 'build', deadline: until(5) } as never)
  const run = query(h)
  await run([holdQuery({ id: deployment, until: until(5) }), fence])
  await assert.rejects(stale.save, /Review changed/)
  assert.equal((await run([activityQuery()]))[0].jobs, 0)
})

test('the pause has one owner, survives other writes and expires by itself', async (t) => {
  const h = await harness()
  t.after(h.close)
  const run = query(h)
  const other = crypto.randomUUID()
  await run([holdQuery({ id: other, until: until(5) }), fence])
  const steps: Steps = {
    id: deployment,
    query: run,
    log() {},
    deploy: () => assert.fail('Must not deploy.'),
    sleep: async () => {},
  }
  await assert.rejects(release(steps), /already in progress/)
  await start(h)
  assert.equal(h.jobs.length, 0)
  assert.equal((await run([activityQuery()]))[0].holder, other)
  // Only the matching deployment can end the pause.
  await run([holdQuery({ id: other, until: until(5), ready: true })])
  await h.wake()
  assert.equal(h.jobs.length, 0)
  await run([releaseQuery(deployment)])
  assert.equal((await run([activityQuery()]))[0].holder, other)
  await run([holdQuery({ id: other, until: Date.now() - 1 })])
  await h.wake()
  assert.equal(h.jobs.length, 1)
})

test('a failed, slow, stopped or unconfirmed deployment resumes checks', async (t) => {
  const h = await harness()
  t.after(h.close)
  const run = query(h)
  const steps: Steps = {
    id: deployment,
    query: run,
    log() {},
    deploy: async () => {},
    sleep: async () => {},
  }
  const holder = async () => (await run([activityQuery()]))[0].holder
  await assert.rejects(
    release({ ...steps, deploy: () => Promise.reject(Error('Upload failed')) }),
    /Upload failed/,
  )
  assert.equal(await holder(), null)
  await assert.rejects(release({ ...steps, confirmMinutes: 0 }), /did not confirm/)
  assert.equal(await holder(), null)
  await start(h)
  const blocked = { ...steps, deploy: () => assert.fail('Must not deploy.') }
  await assert.rejects(release({ ...blocked, waitMinutes: 0 }), /still running/)
  assert.equal(await holder(), null)
  const controller = new AbortController()
  await assert.rejects(
    release({
      ...blocked,
      signal: controller.signal,
      sleep: async () => controller.abort(Error('Deployment stopped.')),
    }),
    /stopped/,
  )
  assert.equal(await holder(), null)
  assert.equal((await h.state()).runs[0].status, 'verifying')
})

// Forward to the real Worker, optionally failing the liveness checks.
async function proxy(h: Harness, fail: (count: number) => boolean) {
  let checks = 0
  const server = createServer(async (req, res) => {
    if (req.url!.endsWith('/active') && fail(++checks)) {
      if (checks % 2) return void req.socket.destroy()
      return void res.writeHead(503).end()
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const headers = new Headers()
    for (const name of ['authorization', 'content-type'])
      if (req.headers[name]) headers.set(name, String(req.headers[name]))
    const reply = await fetch(h.url + req.url, {
      method: req.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    })
    res.writeHead(reply.status, { 'content-type': reply.headers.get('content-type') ?? '' })
    res.end(Buffer.from(await reply.arrayBuffer()))
  }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  return {
    url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    checks: () => checks,
    close: () => server.close(),
  }
}
async function build(h: Harness, url: string, patience: number | undefined, delay: number) {
  const { job, role } = h.jobs.at(-1)!
  // Keep the real verifier alive long enough to exercise its liveness checks.
  const current = await read(h.db)
  const project = current.state.projects[0]
  project.runner = {
    kind: 'browser',
    steps: [],
    setup: ['node', '-e', 'setTimeout(()=>{},' + delay + ')'],
  }
  await current.save()
  return executeJob({
    url,
    jobId: job,
    role,
    secret: h.secrets[role],
    remote: h.remote,
    remoteFor: h.remoteFor,
    patience,
  })
}

test('a running job survives brief connection failures', async (t) => {
  const h = await harness()
  t.after(h.close)
  await start(h)
  const p = await proxy(h, (count) => count <= 3)
  t.after(p.close)
  await build(h, p.url, undefined, 6000)
  assert.ok(p.checks() > 3)
  assert.equal((await h.state()).runs[0].status, 'review')
})

test('a running job still stops at once when cancelled, or when the Worker stays away', async (t) => {
  const h = await harness()
  t.after(h.close)
  const run = await start(h)
  const p = await proxy(h, () => false)
  t.after(p.close)
  const result = assert.rejects(build(h, p.url, undefined, 30000), /stopped or timed out/)
  const deadline = Date.now() + 10000
  while (!(await read(h.db)).state.jobs[0]?.claimed) {
    assert.ok(Date.now() < deadline)
    await sleep(50)
  }
  await h.api('runs/' + run.id, { action: 'cancel' })
  const cancelled = Date.now()
  await result
  assert.ok(Date.now() - cancelled < 8000)
  await start(h)
  const away = await proxy(h, () => true)
  t.after(away.close)
  const begun = Date.now()
  await assert.rejects(build(h, away.url, 1500, 30000), /stopped or timed out/)
  assert.ok(Date.now() - begun < 15000)
})

test('deployment output hides private settings and signed-out access must be refused', async () => {
  const output = redact('OWNER_EMAIL: "me@example.com" at feed.example.com/x id 1234-abcd', [
    'https://feed.example.com',
    'feed.example.com',
    '1234-abcd',
    undefined,
    'at',
  ])
  assert.equal(output, 'OWNER_EMAIL: "***" at ***/x id ***')
  const reply = (status: number) => (async () => new Response(null, { status })) as typeof fetch
  await checkSignedOut('https://feed.example.com', reply(302))
  await checkSignedOut('https://feed.example.com', reply(403))
  await assert.rejects(checkSignedOut('https://feed.example.com', reply(200)), /signed-out/)
  await assert.rejects(checkSignedOut('https://feed.example.com', reply(503)), /error \(503\)/)
})
