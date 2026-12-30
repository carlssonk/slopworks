import { everything } from './layers.ts'
import { chromium } from 'playwright'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { application } from '../cloud/app.ts'
import type { Job } from '../cloud/protocol.ts'
import { harness, proofResponse } from './cloud-harness.ts'
import { listen, post, type Info } from '../runner/client.ts'
import { git } from '../server/git.ts'
import { personalEdits } from '../server/builder.ts'
import { trackRequest, reports } from '../server/meter.ts'
import { detectAgents } from '../server/subscriptions.ts'
import { examples } from '../server/examples.ts'

const info: Info = { name: 'Mini', agents: ['Claude Code', 'Codex'], slots: 2 }
async function pair(h: Awaited<ReturnType<typeof harness>>) {
  const { code } = await h.api('runners/pair', {})
  const init = { url: h.url, secret: code }
  const { secret } = await (await post(init, 'connect', info)).json()
  await assert.rejects(post(init, 'connect', info), /403/)
  const state = await h.state()
  const machine = state.machines!.at(-1)!
  assert.ok(!('digest' in machine))
  assert.ok(!JSON.stringify(state).includes(secret))
  return { connection: { url: h.url, secret }, machine }
}

test('personal runner gets scoped instructions, verifier builds evidence, only publisher updates Git', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { machine, connection } = await pair(h)
  const second = await pair(h)
  const target = { machine: machine.id, agent: 'Claude Code' }
  await h.api('settings', { timeout: 10, target })
  const controller = new AbortController()
  let calls = 0
  const loop = listen(
    connection,
    info,
    controller.signal,
    async (agent, packet) => {
      assert.equal(agent, 'Claude Code')
      if (packet.editable[0] === 'verification.json') {
        assert.deepEqual(packet.editable, ['verification.json'])
        assert.equal(packet.image, undefined)
        return proofResponse(packet.prompt)
      }
      calls++
      assert.match(packet.prompt, /Independent acceptance criteria/)
      assert.deepEqual(packet.editable, ['index.html'])
      assert.ok(!packet.prompt.includes(h.secrets.publish))
      const files = JSON.parse(packet.prompt.split('\n').at(-1)!)
      if (calls === 2) {
        assert.ok(packet.image?.startsWith('iVBOR'))
        assert.match(packet.prompt, /Use orange/)
        assert.match(files['index.html'], /#d6edca/)
      }
      return {
        'index.html':
          files['index.html'] +
          (calls === 1
            ? examples.browser.addition
            : '<style>li:first-child{background:orange}</style>'),
      }
    },
    50,
  )
  t.after(async () => {
    controller.abort()
    await loop
  })
  const run = await h.seed()
  assert.equal(run.status, 'review')
  assert.equal(run.feature?.requirements[0].label, 'Newly logged entry is shown')
  assert.equal(run.provider, target.agent)
  assert.equal(h.head(), run.base)
  assert.equal(
    (await post(second.connection, 'poll', info).then((r) => r.json())).waiting.length,
    0,
  )
  await h.api('runs/' + run.id, {
    action: 'redirect',
    reason: 'Use orange',
    moment: { device: 'mobile', seconds: 0.6 },
  })
  await h.work()
  const [next] = (await h.state()).runs
  assert.equal(next.status, 'review')
  assert.match(next.diff!, /background:orange/)
  assert.equal(calls, 2)
  await h.api('runs/' + next.id, { action: 'approve' })
  const result = await fetch(h.url + '/jobs/' + h.jobs.at(-1)!.job + '/claim', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + connection.secret },
  })
  assert.equal(result.status, 403)
  await h.work()
  assert.equal(h.head(), next.candidate)
  controller.abort()
  await loop
  await h.api('runners/' + machine.id, { action: 'revoke' })
  await assert.rejects(post(connection, 'poll', info), /403/)
  await assert.rejects(
    h.api('runs', { project: run.project, goal: 'Change', criteria: '' }),
    /offline/,
  )
})

test('hosted all-file settings bound each builder reply to the sources actually supplied', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { machine, connection } = await pair(h)
  await h.api('settings', { timeout: 5, target: { machine: machine.id, agent: 'Codex' } })
  writeFileSync(
    join(h.repo, 'index.html'),
    '<link rel="stylesheet" href="theme-9.css"><main>Hiking</main>',
  )
  for (let i = 0; i < 16; i++)
    writeFileSync(join(h.repo, 'theme-' + i + '.css'), '/*' + 'x'.repeat(8000) + '*/')
  git(h.repo, 'add', '.')
  git(h.repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Themes')
  git(h.repo, 'push', h.remote, 'main')
  const path = 'test/trails'
  const { files, profile, base } = await h.api('projects/inspect', { path })
  const p = await h.api('projects', { path, base, profile: { ...profile, editable: files } })
  assert.equal(p.editable.length, 17)
  const target = 'theme-9.css'
  const run = await h.api('runs', {
    project: p.id,
    goal: 'Use orange text in ' + target,
    criteria: '',
  })
  const id = h.jobs.at(-1)!.job
  const working = h.work().catch((e: Error) => e)
  try {
    for (let i = 0; i < 120; i++) {
      const poll = await (await post(connection, 'poll', info)).json()
      if (poll.waiting.includes(id)) break
      await sleep(100)
    }
    const { packet } = await (await post(connection, 'claim', { id })).json()
    const sources = JSON.parse(packet.prompt.split('\n').at(-1))
    assert.deepEqual(packet.editable, Object.keys(sources))
    assert.ok(packet.editable.includes(target))
    const omitted = files.find((file: string) => !packet.editable.includes(file))
    assert.ok(omitted)
    await assert.rejects(
      post(connection, 'complete', { id, edits: { [omitted]: 'invalid' } }),
      /400/,
    )
    await post(connection, 'complete', {
      id,
      edits: { [target]: 'body { background: navy; color: orange; }' },
    })
    const result = await working
    if (result instanceof Error) throw result
    const [review] = (await h.state()).runs
    assert.equal(review.status, 'review')
    assert.ok(review.diff?.includes(target))
    assert.equal(h.head(), base)
  } finally {
    if ((await h.state()).runs[0].status === 'building')
      await h.api('runs/' + run.id, { action: 'cancel' })
    await working
  }
})

test('personal job isolation, cancellation, slot limits and quota pause', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { machine, connection } = await pair(h)
  const other = await pair(h)
  const project = (await h.api('projects', { path: 'test/trails' })).id
  await h.api('settings', {
    timeout: 5,
    target: { machine: machine.id, agent: 'Codex' },
  })
  const start = () => h.api('runs', { project, goal: 'Improve', criteria: '' })
  const run = await start()
  const id = h.jobs.at(-1)!.job
  const extra = await start()
  assert.equal(extra.status, 'building')
  await h.api('runs/' + extra.id, { action: 'cancel' })
  const request = (step: string, data?: object) =>
    fetch(h.url + '/jobs/' + id + '/' + step, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + h.secrets.build },
      body: JSON.stringify(data),
    })
  assert.equal((await request('claim')).status, 200)
  assert.equal((await request('prepare', { prompt: 'one' })).status, 200)
  await assert.rejects(post(other.connection, 'claim', { id }), /409/)
  await post(connection, 'claim', { id })
  await assert.rejects(post(connection, 'claim', { id }), /400/)
  await assert.rejects(post(connection, 'complete', { id, edits: { 'private.key': 'x' } }), /400/)
  assert.equal((await request('verifying')).ok, false)
  await h.api('runs/' + run.id, { action: 'cancel' })
  await assert.rejects(post(connection, 'complete', { id, edits: { 'index.html': 'x' } }), /409/)
  await start()
  const job = h.jobs.at(-1)!.job
  const worker = h.work().catch(() => {})
  for (let i = 0; i < 100; i++) {
    const poll = await (await post(connection, 'poll', info)).json()
    if (poll.waiting.includes(job)) break
    await sleep(100)
  }
  await post(connection, 'claim', { id: job })
  await post(connection, 'failed', { id: job, reason: 'limit' })
  await worker
  const state = await h.state()
  assert.equal(state.runs[0].status, 'failed')
  assert.equal(state.machines![0].paused, true)
  await assert.rejects(start(), /paused/)
  await h.api('runners/' + machine.id, { action: 'resume' })
  await start()
})

test('CLI probes, visual inputs and login refusal use isolated environments', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-clis-'))
  const env = process.env
  process.env = {
    ...env,
    PATH: dir + ':' + env.PATH,
    HOME: dir,
    ANTHROPIC_API_KEY: 'never',
    CODEX_API_KEY: 'never',
    OPENAI_API_KEY: 'never',
    GITHUB_TOKEN: 'never',
    SLOPWORKS_CODEX_ENV: 'example',
  }
  t.after(() => {
    process.env = env
    rmSync(dir, { force: true, recursive: true })
  })
  const stub = (name: string, src: string) =>
    writeFileSync(
      join(dir, name),
      '#!/usr/bin/env node\n' +
        `
    const assert=require('node:assert/strict'),fs=require('node:fs'),args=process.argv.slice(2)
    for(const k of ['ANTHROPIC_API_KEY','CODEX_API_KEY','OPENAI_API_KEY','GITHUB_TOKEN']) assert.ok(!process.env[k])
    const response={edits:[{path:'index.html',content:'updated'}]}
  ` +
        src,
      { mode: 0o700 },
    )
  stub(
    'codex',
    `
    if(args[0]==='login') console.error('Logged in using ChatGPT')
    else{
      assert.equal(args[0],'exec')
      assert.ok(args.includes('--skip-git-repo-check'))
      if(args.includes('--cloud'))assert.equal(args[args.indexOf('--env')+1],'example')
      else {
        assert.ok(args.includes('--ignore-user-config'))
        assert.ok(args.includes('--json'))
        console.log('ignored')
        console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:17,cached_input_tokens:10,output_tokens:3}}))
      }
      assert.equal(fs.readFileSync(args[args.indexOf('--image')+1],'utf8'),'png')
      fs.writeFileSync('result.json',JSON.stringify(response))
    }
  `,
  )
  stub(
    'claude',
    `
    if(args.includes('status'))console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}))
    else{
      assert.equal(args[args.indexOf('--tools')+1],'')
      const input=JSON.parse(fs.readFileSync(0,'utf8'))
      assert.equal(input.message.content[1].source.data,'cG5n')
      assert.equal(args[args.indexOf('--input-format')+1],'stream-json')
      assert.equal(args[args.indexOf('--output-format')+1],'stream-json')
      assert.ok(args.includes('--verbose'))
      console.log(JSON.stringify({type:'assistant',message:'ignore'}))
      console.log(JSON.stringify({type:'result',structured_output:response,usage:{input_tokens:4,output_tokens:2,cache_read_input_tokens:8},total_cost_usd:0}))
    }
  `,
  )
  const agents = detectAgents()
  assert.deepEqual(agents, ['Codex', 'Codex Cloud', 'Claude Code'])
  const packet = { prompt: 'test', editable: ['index.html'], image: 'cG5n' }
  for (const a of agents) {
    const usage = { calls: 0 }
    assert.deepEqual(
      await trackRequest(usage, () => personalEdits(a, packet, new AbortController().signal)),
      {
        'index.html': 'updated',
      },
    )
    assert.equal(usage.calls, 1)
    assert.equal(reports(usage)?.tokens, a === 'Codex' ? 20 : a === 'Claude Code' ? 14 : undefined)
    assert.equal(reports(usage)?.estimateUsd, a === 'Claude Code' ? 0 : undefined)
  }
  stub('codex', `console.error('Logged in using an API key')`)
  stub('claude', `console.log(JSON.stringify({loggedIn:true,authMethod:'api_key'}))`)
  assert.deepEqual(detectAgents(), [])
  for (const a of agents)
    await assert.rejects(
      personalEdits(a, packet, new AbortController().signal),
      /subscription login/,
    )
})

test('two projects run concurrently with independent Cloud callbacks and cancellation', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', {
    timeout: 10,
    target: { agent: 'Claude Code Cloud', machine: 'routine' },
  })
  const runs: { id: string }[] = []
  for (const path of ['test/trails', 'test/second']) {
    const { id: project } = await h.api('projects', { path })
    runs.push(
      await h.api('runs', { project, goal: 'Change style', criteria: '', layers: everything }),
    )
  }
  assert.equal((await h.state()).runs.filter((r) => r.status === 'building').length, 2)
  const workers = h.jobs.map((j) => h.work(j).catch(() => {}))
  for (let i = 0; i < 100 && h.fires.length < 2; i++) await sleep(100)
  assert.equal(h.fires.length, 2)
  const first = h.fires.find((f) => f.id === h.jobs[0].job)!
  const second = h.fires.find((f) => f.id === h.jobs[1].job)!
  const c = { url: h.url, secret: second.secret }
  await assert.rejects(post(c, 'claim', { id: first.id }), /409/)
  await h.api('runs/' + runs[0].id, { action: 'cancel' })
  await assert.rejects(post({ ...c, secret: first.secret }, 'claim', { id: first.id }), /403/)
  let current = second
  for (const stage of ['criteria', 'build', 'plan', 'challenge']) {
    const client = { ...c, secret: current.secret }
    const { packet } = await (await post(client, 'claim', { id: current.id })).json()
    assert.deepEqual(packet.editable, stage === 'build' ? ['index.html'] : ['verification.json'])
    const files = stage === 'build' ? JSON.parse(packet.prompt.split('\n').at(-1)) : {}
    const edits =
      stage === 'build'
        ? { 'index.html': files['index.html'] + examples.browser.addition }
        : proofResponse(packet.prompt)
    const length: number = h.fires.length
    await post(client, 'complete', { id: current.id, edits })
    if (stage === 'challenge') break
    for (let i = 0; i < 200 && h.fires.length === length; i++) await sleep(100)
    assert.equal(h.fires.length, length + 1)
    await assert.rejects(post(client, 'claim', { id: current.id }), /403/)
    current = h.fires.at(-1)!
  }
  await Promise.all(workers)
  const state = await h.state()
  assert.equal(state.runs.find((r) => r.id === runs[0].id)!.status, 'cancelled')
  assert.equal(state.runs.find((r) => r.id === runs[1].id)!.status, 'review')
  assert.equal(state.runs.find((r) => r.id === runs[0].id)!.sessions?.[0].status, 'stopped')
  const sessions = state.runs.find((r) => r.id === runs[1].id)!.sessions!
  assert.deepEqual(
    sessions.map((s) => s.stage),
    ['criteria', 'build', 'plan', 'challenge'],
  )
  assert.ok(sessions.every((s) => s.status === 'complete' && s.id?.startsWith('session_test')))
  assert.equal(new Set(sessions.map((s) => s.id)).size, 4)
  await assert.rejects(post(c, 'claim', { id: second.id }), /403/)
})

for (const linked of [false, true])
  test(
    'an expired verifier gets one fresh sandbox for saved edits and rejects old callbacks · ' +
      (linked ? 'linked' : 'single'),
    async (t) => {
      const h = await harness()
      t.after(h.close)
      const { machine, connection } = await pair(h)
      let p = await h.api('projects', { path: 'test/trails' })
      const project = p.id
      if (linked)
        for (const path of ['test/second', 'test/third']) {
          const { profile, base } = await h.api('projects/inspect', { path })
          p = await h.api('projects/' + project + '/repositories', {
            action: 'save',
            path,
            base,
            profile,
            readOnly: false,
            version: p.version,
          })
        }
      const repositories = linked ? p.linked.map((r: { id: string }) => r.id) : undefined
      const edits = { [linked ? 'second/index.html' : 'index.html']: 'saved' }
      await h.api('settings', { timeout: 5, target: { machine: machine.id, agent: 'Codex' } })
      await h.api('runs', { project, repositories, goal: 'Improve', criteria: '' })
      const id = h.jobs[0].job
      const original = (step: string, data?: object) =>
        fetch(h.url + '/jobs/' + id + '/' + step, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + h.secrets.build },
          body: JSON.stringify(data),
        })
      assert.equal((await original('claim')).status, 200)
      assert.equal((await original('prepare', { prompt: 'first' })).status, 200)
      await post(connection, 'claim', { id })
      await post(connection, 'complete', { id, edits })
      assert.equal((await h.state()).runs[0].awaitingVerification, true)
      const expire = () =>
        h.db
          .prepare("UPDATE records SET value=json_set(value,'$.deadline',?) WHERE key='job'")
          .bind(Date.now() - 1000)
          .run()
      await expire()
      const retries: { job: Job; secret: string }[] = []
      const app = application({
        authenticate: async (req) =>
          new URL(req.url).pathname.startsWith('/jobs/personal/') ? 'personal' : 'sandbox',
        source: {
          backend: 'Sandbox',
          repositories: async () => [],
          inspect: async () => {
            throw new Error('unexpected project fetch')
          },
          head: async () => h.head(),
          dispatch: async (job, repo, personal, secret) => {
            assert.equal(repo, linked ? 'test/second' : 'test/trails')
            assert.deepEqual(
              job.repositories,
              linked
                ? [
                    { path: 'test/second', write: false },
                    { path: 'test/third', write: false },
                  ]
                : undefined,
            )
            assert.equal(personal, true)
            assert.ok(secret)
            retries.push({ job, secret })
          },
        },
      })
      const request = (path: string, secret: string, data?: object) =>
        app.request(
          path,
          {
            method: data ? 'POST' : 'GET',
            headers: { authorization: 'Bearer ' + secret },
            body: JSON.stringify(data),
          },
          { DB: h.db, MEDIA: h.media },
        )
      const poll = () => request('/jobs/personal/poll', connection.secret, info)
      assert.equal((await poll()).status, 200)
      assert.equal(retries.length, 1)
      const { job, secret } = retries[0]
      assert.notEqual(job.id, id)
      assert.equal(job.role, 'build')
      assert.ok(job.deadline <= Date.now() + 300000)
      assert.equal((await original('verifying')).status, 409)
      const path = '/jobs/' + job.id + '/'
      assert.equal((await request(path + 'claim', connection.secret, {})).status, 409)
      assert.equal((await request(path + 'claim', secret, {})).status, 200)
      assert.equal((await request(path + 'prepare', secret, { prompt: 'ignored' })).status, 200)
      assert.deepEqual(await (await request(path + 'edits', secret)).json(), edits)
      assert.deepEqual((await (await poll()).json()).waiting, [])
      await expire()
      assert.equal((await poll()).status, 200)
      assert.equal(retries.length, 1)
      assert.equal((await h.state()).runs[0].status, 'failed')
    },
  )

test('Checks re-records a legacy review with verifier-only packets and the exact Git bundle', async (t) => {
  const h = await harness()
  const original = await h.seed()
  assert.equal(original.feature, undefined)
  const { machine, connection } = await pair(h)
  await h.api('settings', { timeout: 5, target: { machine: machine.id, agent: 'Codex' } })
  const ctrl = new AbortController()
  let calls = 0
  const loop = listen(
    connection,
    info,
    ctrl.signal,
    async (_, packet) => {
      calls++
      assert.deepEqual(packet.editable, ['verification.json'])
      return proofResponse(packet.prompt)
    },
    50,
  )
  const browser = await chromium.launch()
  t.after(async () => {
    ctrl.abort()
    await loop
    await browser.close()
    await h.close()
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const checks = page.getByRole('button', { name: /Review evidence/ })
  await checks.click()
  await page.getByRole('button', { name: 'Record feature demo' }).click()
  await page.getByText('Feature demo requested').waitFor()
  await h.work()
  const [next, old] = (await h.state()).runs
  assert.equal(next.status, 'review', next.error)
  assert.equal(old.status, 'revised')
  assert.equal(next.diff, original.diff)
  assert.equal(next.candidate, original.candidate)
  assert.equal(calls, 2)
  assert.equal(h.head(), original.base)
  await page.reload()
  await checks.click()
  await page.getByText('Demo goals · After').waitFor()
  await page.getByText('Observed by Slopworks').waitFor()
  assert.ok(await page.locator('.details').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await h.api('runs/' + next.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), original.candidate)
})

test('runner presence stays compatible with the released Worker across poll conflicts', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const step = new URL(url).pathname.split('/').pop()!
    calls.push(step)
    // The deployed version accepts only these fields. A new capability must
    // survive conflict retries without breaking the previous presence schema.
    assert.deepEqual(JSON.parse(String(init.body)), { ...info, native: true })
    assert.equal(new Headers(init.headers).get('X-Slopworks-Inspect'), '1')
    if (calls.length === 2)
      return Response.json({ error: 'Review changed. Refresh and retry.' }, { status: 409 })
    return Response.json({})
  })
  const connection = { url: 'https://worker.invalid', secret: 'example' }
  const upgraded = { ...info, native: true, inspect: true }
  await post(connection, 'connect', upgraded)
  await post(connection, 'poll', upgraded)
  assert.deepEqual(calls, ['connect', 'poll', 'poll'])
})

test('stopping an idle runner cancels a poll waiting for a cold container', async (t) => {
  const controller = new AbortController()
  let cancelled = false
  t.mock.method(
    globalThis,
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => {
          cancelled = true
          reject(init.signal!.reason)
        })
        controller.abort()
      }),
  )
  await listen({ url: 'https://worker.invalid', secret: 'example' }, info, controller.signal)
  assert(cancelled)
})
