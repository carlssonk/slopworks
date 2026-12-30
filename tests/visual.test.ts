import { planned } from './layers.ts'
import { writeFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { read } from '../cloud/database.ts'
import { harness } from './cloud-harness.ts'
import { post } from '../runner/client.ts'
import { assessVisual, visualPacket } from '../server/visual.ts'
import { prepareVisual } from '../cloud/visual.ts'
import { Store } from '../server/store.ts'
import type { Builder } from '../server/builder.ts'
import { blob } from '../server/git.ts'
import { examples } from '../server/examples.ts'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const target = { agent: 'Claude Code Cloud', machine: 'routine' }
function findings(code: string) {
  const pass = { status: 'pass', note: 'Desktop and mobile show the new highlight.' }
  return {
    'visual.json': JSON.stringify({
      code,
      objective: pass,
      regressions: pass,
      design: { status: 'concern', note: 'The mobile entry looks crowded near the checkmark.' },
      evidence: {
        status: 'uncertain',
        note: 'The frames do not establish the duration of the animation.',
      },
    }),
  }
}
test('Visual findings must cover all categories, match the image and contain no other edits', () => {
  assert.equal(assessVisual(findings('45678'), '45678').status, 'complete')
  for (const payload of [
    findings('99999'),
    { 'visual.json': 'bad' },
    { ...findings('45678'), 'index.html': 'unsafe' },
    { 'visual.json': '{"code":"45678"}' },
  ]) {
    assert.deepEqual(assessVisual(payload, '45678'), { status: 'unavailable', reason: 'invalid' })
  }
})

test('Visual review is opt-in and separate from the builder, presents findings and never changes the reviewed commit', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(9000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Agents')
  const select = page.getByLabel('Visual reviewer')
  assert.equal(await select.inputValue(), '')
  await select.selectOption({ label: 'Claude Code Cloud · Scheduled task' })
  const corrections = page.getByLabel('Visual corrections')
  assert.equal(await corrections.inputValue(), 'advisory')
  await corrections.selectOption('once')
  await page.getByText(/one extra build and visual review/).waitFor()
  await corrections.selectOption('advisory')
  await click('Save settings')
  await page.getByText('Settings saved').waitFor()
  const settings = await h.state()
  assert.deepEqual(settings.reviewer, target)
  assert.equal(settings.autoVisualRepair, false)
  assert.equal(settings.target, undefined)
  const run = await h.seed()
  assert.equal(run.status, 'review')
  assert.equal(run.visual?.status, 'pending')
  assert.equal(h.fires.length, 1)
  assert.equal(h.jobs.length, 1)
  const { id, secret } = h.fires[0]
  const { state } = await read(h.db)
  assert.equal(state.jobs.length, 0)
  const { code } = state.visualTasks[0]
  const call = (step: string, data = {}) =>
    fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...data }),
    })
  assert.ok(!(await call('claim', { id: 'other' })).ok)
  const { packet } = await (await call('claim')).json()
  assert.deepEqual(packet.editable, ['visual.json'])
  assert.match(packet.image, /^iVBOR/)
  assert.equal(packet.workspace, undefined)
  assert.ok(!packet.prompt.includes(code))
  assert.ok(!JSON.stringify(run).includes(packet.image))
  assert.ok(!packet.prompt.includes('<html'))
  assert.ok(packet.prompt.includes(run.goal))
  assert.ok(!(await call('workspace')).ok)
  assert.ok(!(await call('claim')).ok)
  await page.reload()
  await page.getByText('Reviewing visuals').waitFor()
  assert.ok(await page.getByRole('button', { name: 'Approve', exact: true }).isEnabled())
  assert.equal((await call('complete', { edits: findings(code) })).status, 200)
  assert.ok(!(await call('complete', { edits: findings(code) })).ok)
  await page.getByText('1 visual concern').waitFor()
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 720 })
    assert.ok(await page.locator('.proof').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(
      await page
        .locator('.review')
        .evaluate((el) => el.getBoundingClientRect().height <= innerHeight),
    )
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '.slopworks-cloud/visual-' + width + '.png' })
  }
  await page.getByText('1 visual concern').click()
  await page.getByText('Design · Concern').waitFor()
  assert.match(await page.locator('.visual-details .row').first().innerText(), /Design/)
  await page.getByText('Evidence · Unclear').waitFor()
  if (process.env.SLOPWORKS_SCREENSHOTS)
    await page.screenshot({ path: '.slopworks-cloud/visual-detail.png' })
  const [updated] = (await h.state()).runs
  assert.equal(updated.status, 'review')
  assert.equal(updated.visual?.status, 'complete')
  assert.equal(updated.candidate, run.candidate)
  assert.equal(h.head(), run.base)
  assert.equal(updated.sessions?.at(-1)?.status, 'complete')
  assert.deepEqual(updated.checks, run.checks)
  assert.equal(h.jobs.length, 1)
  assert.equal(await h.media.head('handoffs/' + id + '/input'), null)
})

test('A paired visual reviewer receives only evidence, can fail independently and times out without locking approval', async (t) => {
  const h = await harness()
  t.after(h.close)
  const info = { name: 'Mac', agents: ['Codex'], slots: 1 }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const connection = { url: h.url, secret }
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 10, reviewer: { machine, agent: 'Codex' } })
  const run = await h.seed()
  assert.equal(run.visual?.status, 'pending')
  const { waiting } = await (await post(connection, 'poll', info)).json()
  assert.equal(waiting.length, 1)
  const id = waiting[0]
  const { packet, agent } = await (await post(connection, 'claim', { id })).json()
  assert.equal(agent, 'Codex')
  assert.deepEqual(packet.editable, ['visual.json'])
  assert.ok(packet.image)
  await post(connection, 'failed', { id, reason: 'failed' })
  const [current] = (await h.state()).runs
  assert.equal(current.status, 'review')
  assert.deepEqual(current.visual, { status: 'unavailable', reason: 'provider' })
  const next = await read(h.db)
  await prepareVisual(next.state, h.media, next.state.runs[0], {
    code: '12345',
    image: packet.image,
  })
  const task = next.state.visualTasks[0]
  task.deadline = Date.now() - 1
  await next.save()
  const [expired] = (await h.state()).runs
  assert.deepEqual(expired.visual, { status: 'unavailable', reason: 'timeout' })
  await assert.rejects(post(connection, 'claim', { id: task.id }))
  assert.equal(await h.media.head('handoffs/' + task.id + '/input'), null)
  await h.api('runs/' + run.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), run.candidate)
})

test('Local adapter sees the matched image and no code, invalid review stays advisory', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { goal, criteria, addition } = examples.browser
  const builder: Builder = async (p, _r, base) => ({
    'index.html': blob(p.path, base, 'index.html').toString() + addition,
  })
  builder.ask = async (prompt) =>
    JSON.stringify(
      prompt.includes('Before implementation')
        ? [{ label: 'A new hike appears', interactive: true }]
        : [
            { fill: 'input', value: 'North trail' },
            { click: 'button' },
            { test: 1, text: 'North trail' },
          ],
    )
  let packet: ReturnType<typeof visualPacket> | undefined
  builder.review = async (input) => {
    packet = input as ReturnType<typeof visualPacket>
    return { 'visual.json': '{}' }
  }
  const store = new Store(join(h.repo, '..', 'state'), builder)
  store.state.localReviewer = 'adapter'
  const project = store.add(h.repo)
  const run = store.start(project.id, goal, criteria, undefined, undefined, { layers: planned })
  await store.execute(run)
  assert.equal(run.status, 'review')
  for (let i = 0; i < 200 && run.visual?.status === 'pending'; i++) await sleep(100)
  assert.ok(packet)
  assert.ok(packet.image.startsWith('iVBOR'))
  assert.match(packet.prompt, /A new hike appears/)
  if (process.env.SLOPWORKS_SCREENSHOTS)
    writeFileSync('.slopworks-cloud/visual-actions.png', Buffer.from(packet.image, 'base64'))
  assert.deepEqual(packet.editable, ['visual.json'])
  assert.ok(!packet.prompt.includes(addition))
  assert.deepEqual(run.visual, { status: 'unavailable', reason: 'invalid' })
  assert.equal(run.status, 'review')
  assert.ok(!store.active.size)
})
