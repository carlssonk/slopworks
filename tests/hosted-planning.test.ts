import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { harness } from './cloud-harness.ts'
import { read } from '../cloud/database.ts'

async function post(client: { url: string; secret: string }, step: string, data: object) {
  const res = await fetch(client.url + '/jobs/personal/' + step, {
    method: 'POST',
    headers: { 'X-Slopworks-Task': client.secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw Error('Runner ' + step + ' failed (' + res.status + ')')
  return res
}

type Harness = Awaited<ReturnType<typeof harness>>
const target = { machine: 'routine', agent: 'Claude Code Cloud' }
async function until(ready: () => boolean) {
  for (let n = 0; n < 160 && !ready(); n++) await wait(50)
  assert.ok(ready(), 'Expected planning handoff')
}
async function connect(t: TestContext) {
  const h = await harness(true)
  t.after(h.close)
  const p = await h.api('projects', { path: 'test/trails' })
  await h.api('settings', { timeout: 5, target })
  assert.equal((await h.state()).refinementAvailable, false)
  await h.api('claude', { action: 'test' })
  const { id, secret } = h.fires.shift()!
  const client = { url: h.url, secret }
  await post(client, 'claim', { id, workspaceVersion: 1, inspect: true })
  await post(client, 'complete', { id, edits: { 'connection.txt': 'connected' } })
  assert.equal((await h.state()).refinementAvailable, true)
  const path = 'projects/' + p.id + '/refine'
  const input = {
    agent: target.agent,
    version: p.version ?? p.id,
    message: 'Which files handle logging?',
    goal: '',
    evidence: '',
    criteria: '',
    answers: [],
    interview: false,
  }
  return { h, p, path, input }
}
async function claim(h: Harness) {
  const work = h.work().catch((e: Error) => e)
  await until(() => !!h.fires.length)
  const { id, secret } = h.fires.shift()!
  const client = { url: h.url, secret }
  const { packet } = await (
    await post(client, 'claim', { id, workspaceVersion: 1, inspect: true })
  ).json()
  assert(packet.workspace && packet.inspect)
  assert.match(packet.prompt, /planning request/)
  const archive = await post(client, 'workspace', { id })
  assert.equal(Buffer.from(await archive.arrayBuffer()).readUInt16BE(), 0x1f8b)
  const complete = async (result: object) => {
    await post(client, 'complete', { id, edits: { 'verification.json': JSON.stringify([result]) } })
    assert.equal(await work, undefined)
  }
  return { packet, complete, client, id, work }
}

test('Hosted Direct chat answers questions, keeps a browser draft and starts only the approved description', async (t) => {
  const { h } = await connect(t)
  const base = h.head()
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(9000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.goto(h.url)
  await click('New task')
  await page.getByText('Talk through a change').waitFor()
  const box = page.getByLabel('Planning message')
  await box.fill('Which files handle logging?')
  await box.press('Enter')
  await until(() => h.jobs.length === 1)
  const first = await claim(h)
  assert.match(first.packet.prompt, /Which files handle logging/)
  assert(!JSON.stringify(await h.state()).includes('Which files handle logging'))
  await assert.rejects(
    post(first.client, 'complete', { id: first.id, edits: { 'index.html': 'unauthorized' } }),
    /400/,
  )
  await first.complete({ reply: 'The form is in index.html.', goal: '' })
  await page.getByText('The form is in index.html.').waitFor()
  assert.equal((await h.state()).runs.length, 0)
  assert.equal((await read(h.db)).state.planning?.length, 0)
  await page.reload()
  await click('New task')
  await page.getByText('The form is in index.html.').waitFor()
  await page.setViewportSize({ width: 375, height: 720 })
  await click('Add evidence')
  await page.getByText(/in hosted run history/).waitFor()
  await page.getByLabel('Reproduction steps, report or log excerpt').fill('Missing label on mobile')
  await click('Evidence attached')
  await box.fill('Please improve the form')
  await click('Send message')
  await until(() => h.jobs.length === 2)
  const next = await claim(h)
  assert.match(next.packet.prompt, /The form is in index.html/)
  assert.match(next.packet.prompt, /Missing label on mobile/)
  await next.complete({ reply: 'Updated the draft.', goal: 'Improve the hike form' })
  await page.getByText('Updated the draft.').waitFor()
  assert.equal((await h.state()).runs.length, 0)
  assert.equal(await page.locator('.task-copy').textContent(), 'Improve the hike form')
  assert.equal(h.head(), base)
  await click('Start task')
  await until(() => h.jobs.length === 3)
  const state = await h.state()
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].goal, 'Improve the hike form')
  assert.equal(state.runs[0].evidence, 'Missing label on mobile')
  assert(!JSON.stringify(state).includes('Which files handle logging'))
})

test('Hosted planning supports interview, cancellation, stale settings and malformed replies', async (t) => {
  const { h, p, path, input } = await connect(t)
  const start = await h.api(path, {
    ...input,
    goal: 'Fix hiking',
    message: undefined,
    interview: true,
  })
  const job = await claim(h)
  await job.complete({
    goal: 'Fix the trail form',
    assumption: 'Keep the list.',
    questions: ['Which field?'],
  })
  const draft = await h.api(path + '/' + start.ticket, {})
  assert.deepEqual(draft.questions, ['Which field?'])
  const { ticket } = await h.api(path, input)
  const cancelled = await claim(h)
  assert.equal((await h.request(path, input)).status, 400)
  await h.api(path + '/' + ticket, { cancel: true })
  assert.equal((await h.state()).occupiedSlots, 0)
  await assert.rejects(post(cancelled.client, 'workspace', { id: cancelled.id }), /403|409/)
  await cancelled.work
  assert.equal((await h.media.list({ prefix: 'handoffs/' })).objects.length, 0)
  const invalid = await h.api(path, input)
  await (await claim(h)).complete({ edits: 'no' })
  await assert.rejects(h.api(path + '/' + invalid.ticket, {}), /planning reply/)
  const stale = await h.api(path, input)
  await (await claim(h)).complete({ goal: '', reply: 'A prior reply' })
  const { state, save } = await read(h.db)
  state.projects.find((x) => x.id === p.id)!.version = crypto.randomUUID()
  await save()
  await assert.rejects(h.api(path + '/' + stale.ticket, {}), /changed/)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal((await read(h.db)).state.planning?.length, 0)
})

test('An abandoned hosted chat releases the slot, then expires without a task', async (t) => {
  const { h, path, input } = await connect(t)
  const { ticket } = await h.api(path, input)
  assert.deepEqual(await h.api(path + '/' + ticket, {}), { ticket })
  const active = await read(h.db)
  active.state.jobs[0].deadline = Date.now() - 1
  await active.save()
  assert.equal((await h.state()).occupiedSlots, 0)
  const expired = await read(h.db)
  const item = expired.state.planning![0]
  assert.equal(item.request, undefined)
  item.expires = Date.now() - 1
  await expired.save()
  assert.equal((await h.request(path + '/' + ticket, {})).status, 404)
  assert.equal((await read(h.db)).state.planning?.length, 0)
  assert.equal((await h.state()).runs.length, 0)
})
