import { everything, planned } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { post } from '../runner/client.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { examples } from '../server/examples.ts'
import { harness, proofResponse } from './cloud-harness.ts'
import { read } from '../cloud/database.ts'
import { savedRoutine } from '../cloud/routine.ts'

const connection = {
  id: 'https://api.anthropic.com/v1/claude_code/routines/trig_Test/fire',
  token: 'test-only-credential',
}
const target = { agent: 'Claude Code Cloud', machine: 'routine' }
type Harness = Awaited<ReturnType<typeof harness>>
async function connect(h: Harness) {
  const { id, secret } = h.fires.at(-1)!
  const client = { url: h.url, secret }
  const { packet } = await (await post(client, 'claim', { id })).json()
  assert.deepEqual(packet.editable, ['connection.txt'])
  assert.ok(!JSON.stringify(packet).includes('index.html'))
  assert.equal((await h.state()).claude?.test?.status, 'generating')
  await assert.rejects(
    post(client, 'complete', { id, edits: { 'index.html': 'unauthorized' } }),
    /400/,
  )
  await post(client, 'complete', { id, edits: { 'connection.txt': 'connected' } })
  await assert.rejects(post(client, 'claim', { id }), /403/)
}
test('Agents tests and saves Claude without a paired runner, then shows the session link', async (t) => {
  const h = await harness()
  const browser = await chromium.launch()
  t.after(async () => {
    await browser.close()
    await h.close()
  })
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(9000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Agents')
  await click('Connect Claude')
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByLabel('Trigger token').getAttribute('type'), 'password')
  const instructions = (await dialog.locator('pre').textContent())!
  assert.ok(instructions.includes(h.url + '/jobs/personal/'))
  assert.match(instructions, /CF-Access-Client-Id to the value of the SLOPWORKS_ACCESS_CLIENT_ID/)
  assert.match(instructions, /proxy adds CF-Access-Client-Secret/)
  assert.match(instructions, /"workspaceVersion":1/)
  assert.match(instructions, /Only if packet.workspace is true/)
  assert.match(instructions, /X-Slopworks-Task to the exact 64/)
  assert.match(await dialog.innerText(), /CF-Access-Client-Secret, clear the prefix/)
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 760 })
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '.slopworks-cloud/claude-' + width + '.png' })
  }
  await dialog.getByLabel('Fire URL or trigger ID').fill(connection.id)
  await dialog.getByLabel('Trigger token').fill(connection.token)
  await click('Test and connect')
  await page.getByText('Waiting for Claude to connect').waitFor()
  const link = page.getByRole('link', { name: 'Open test in Claude' })
  assert.equal(await link.getAttribute('href'), 'https://claude.ai/code/session_test1')
  assert.equal((await h.state()).routine, false)
  await assert.rejects(h.api('settings', { timeout: 10, target }), /Connect Claude/)
  await connect(h)
  await page.getByText('Connection verified').waitFor()
  await page.getByRole('button', { name: 'Copy task instructions' }).waitFor()
  assert.equal((await h.state()).target, undefined)
  await page
    .getByLabel('Agent and authentication')
    .selectOption({ label: 'Claude Code Cloud · Scheduled task' })
  await click('Save settings')
  await page.getByText('Settings saved').waitFor()
  assert.deepEqual((await h.state()).target, target)
  assert.equal(h.jobs.length, 0)
  await assert.rejects(h.api('claude', { action: 'disconnect' }), /another builder/)
  const state = await h.state()
  const stored = (await read(h.db)).state
  assert.ok(stored.claudeTrigger)
  assert.ok(!JSON.stringify(stored).includes(connection.token))
  for (const secret of [
    connection.token,
    h.fires[0].secret,
    stored.claudeTrigger.ciphertext,
    'fe'.repeat(32),
  ])
    assert.ok(!JSON.stringify(state).includes(secret))
  await assert.rejects(savedRoutine(stored.claudeTrigger, 'ab'.repeat(32)), /Cannot open/)
  await h.api('claude', { action: 'test' })
  assert.equal(h.fires.length, 2)
  await h.api('claude', { action: 'cancel' })
  const last = h.fires.at(-1)!
  await assert.rejects(post({ url: h.url, secret: last.secret }, 'claim', { id: last.id }), /403/)
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  await h.api('runs', {
    project,
    goal: 'Highlight the latest entry',
    criteria: '',
    layers: everything,
  })
  const worker = h.work().catch((error: Error) => error)
  await page.getByRole('button', { name: /^Review feed/ }).click()
  const session = page.getByRole('link', { name: 'Open in Claude' })
  assert.equal(await session.getAttribute('href'), 'https://claude.ai/code/session_test3')
  for (const index of [2, 3, 4, 5]) {
    for (let i = 0; i < 240 && !h.fires[index]; i++) await sleep(100)
    const { id, secret } = h.fires[index]
    const callback = async (step: string, edits?: Record<string, string>) => {
      const response = await fetch(h.url + '/jobs/personal/' + step, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Slopworks-Task': secret },
        body: JSON.stringify({ id, edits }),
      })
      assert.equal(response.status, 200)
      return response.json()
    }
    const { packet } = await callback('claim')
    const files = index === 3 ? JSON.parse(packet.prompt.split('\n').at(-1)) : {}
    const edits =
      index === 3
        ? { 'index.html': files['index.html'] + examples.browser.addition }
        : proofResponse(packet.prompt)
    await callback('complete', edits)
  }
  assert.equal(await worker, undefined)
  const [review] = (await h.state()).runs
  assert.equal(review.status, 'review', review.error)
  assert.equal(h.head(), review.base)
  assert.equal(review.feature?.requirements.length, 1)
  await click('Activity')
  const build = page.getByRole('link', { name: 'Build', exact: true })
  assert.equal(await build.getAttribute('href'), 'https://claude.ai/code/session_test4')
  await page.getByRole('link', { name: 'Independent challenge', exact: true }).waitFor()
  assert.equal(await page.locator('a[href^="https://claude.ai/code/session_"]').count(), 4)
  assert.equal(review.challenge?.verdict, 'concern')
  await h.api('settings', { timeout: 10, target: null })
  await h.api('claude', { action: 'disconnect' })
  assert.equal((await h.state()).routine, false)
  assert.equal((await read(h.db)).state.claudeTrigger, undefined)
})
test('failed, expired and cancelled Claude tests cannot replace the last verified trigger', async (t) => {
  const h = await harness()
  t.after(h.close)
  const start = () => h.api('claude', { action: 'test', connection })
  await assert.rejects(
    h.api('claude', {
      action: 'test',
      connection: { ...connection, id: 'https://example.org/trig_Test/fire' },
    }),
    /Fire URL/,
  )
  assert.equal(h.fires.length, 0)
  await start()
  await assert.rejects(start(), /already running/)
  await connect(h)
  const saved = (await read(h.db)).state.claudeTrigger
  for (const fireStatus of [401, 429, 500]) {
    h.test.fireStatus = fireStatus
    await start()
    const state = await h.state()
    assert.equal(state.claude?.test?.status, 'failed')
    assert.ok(!JSON.stringify(state).includes('private provider response'))
    assert.deepEqual((await read(h.db)).state.claudeTrigger, saved)
  }
  h.test.fireStatus = 200
  await start()
  const { state, save } = await read(h.db)
  state.claudeProbe!.deadline = Date.now() - 1
  await save()
  assert.equal((await h.state()).claude?.test?.status, 'failed')
  const last = h.fires.at(-1)!
  await assert.rejects(post({ url: h.url, secret: last.secret }, 'claim', { id: last.id }), /403/)
  assert.deepEqual((await read(h.db)).state.claudeTrigger, saved)
  assert.equal((await read(h.db)).state.claudeProbe?.pending, undefined)
  await h.api('settings', { timeout: 10, target })
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  await h.api('runs', { project, goal: 'Change style', criteria: '' })
  await assert.rejects(start(), /active Claude jobs/)
  h.test.fireStatus = 429
  await assert.rejects(h.work(), /prepare/)
  const failed = (await h.state()).runs[0]
  assert.equal(failed.status, 'failed')
  assert.match(failed.error!, /rate limit/)
  assert.equal(failed.sessions?.[0].status, 'failed')
})

test('Claude callbacks survive unfamiliar launch metadata and distinguish missing, malformed and stale credentials', async (t) => {
  const h = await harness()
  t.after(h.close)
  const launch = async (metadata: Record<string, unknown>) => {
    h.test.fireMetadata = metadata
    await h.api('claude', { action: 'test', connection })
    const test = (await h.state()).claude!.test!
    assert.equal(test.status, 'waiting')
    return test.session
  }
  assert.equal(await launch({ claude_code_session_id: 'cse_example' }), 'cse_example')
  await h.api('claude', { action: 'cancel' })
  assert.equal(
    await launch({ claude_code_session_url: 'https://claude.ai/code/session-123?source=external' }),
    'session-123',
  )
  await h.api('claude', { action: 'cancel' })
  assert.equal(
    await launch({ claude_code_session_url: 'https://example.invalid/code/session_other' }),
    undefined,
  )
  const { id, secret } = h.fires.at(-1)!
  const send = (step: string, key?: string, extra?: Record<string, string>) =>
    fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key !== undefined ? { 'X-Slopworks-Task': key } : {}),
        ...extra,
      },
      body: JSON.stringify({ id, edits: { 'connection.txt': 'connected' } }),
    })
  for (const [key, reason] of [
    [undefined, /Missing/],
    ['Bearer ' + secret, /Malformed/],
    ['0'.repeat(64), /inactive/],
  ] as const) {
    const res = await send('claim', key)
    assert.equal(res.status, 403)
    const { error } = await res.json()
    assert.match(error, reason)
    assert.ok(!error.includes(secret))
  }
  assert.equal((await send('poll', secret)).status, 403)
  assert.equal((await send('claim', secret, { Authorization: 'unrelated' })).status, 200)
  assert.equal((await send('complete', secret)).status, 200)
  assert.equal((await send('claim', secret)).status, 403)
  assert.equal((await h.state()).claude?.test?.status, 'passed')
})

test('the Worker rejects invalid criteria before acknowledging Claude or starting the builder', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', { timeout: 10, target })
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  await h.api('runs', { project, goal: 'Change form styling', criteria: '', layers: planned })
  const work = h.work().catch((e: Error) => e)
  for (let n = 0; n < 100 && !h.fires.length; n++) await sleep(100)
  const { id, secret } = h.fires[0]
  const send = (step: string, edits?: object) =>
    fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, edits }),
    })
  const { packet } = await (await send('claim')).json()
  assert.match(packet.prompt, /maximum 512/)
  const res = await send('complete', {
    'verification.json': JSON.stringify([{ label: 'x'.repeat(513), interactive: false }]),
  })
  assert.equal(res.status, 422)
  const { error } = await res.json()
  assert.match(error, /criterion 1.*512-character/)
  assert.ok((await work) instanceof Error)
  const [run] = (await h.state()).runs
  assert.equal(run.status, 'failed')
  assert.equal(run.error, error)
  assert.equal(run.sessions?.[0].status, 'failed')
  assert.equal(h.fires.length, 1)
  assert.equal(h.head(), run.base)
})
