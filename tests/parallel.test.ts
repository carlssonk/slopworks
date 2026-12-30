import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'
import { harness, proofResponse } from './cloud-harness.ts'
import { listen, post, type Info } from '../runner/client.ts'
import { examples } from '../server/examples.ts'

const info: Info = { name: 'Mini', agents: ['Codex'], slots: 2 }

test(
  'two simultaneous requests build and verify in parallel on a single paired runner',
  { timeout: 45000 },
  async (t) => {
    const h = await harness()
    const ctrl = new AbortController()
    let loop: Promise<void> | undefined
    t.after(async () => {
      ctrl.abort()
      await loop
      await h.close()
    })
    const { code } = await h.api('runners/pair', {})
    const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
    const machine = (await h.state()).machines![0].id
    await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
    const projects = []
    for (const path of ['test/trails', 'test/second', 'test/third'])
      projects.push(await h.api('projects', { path }))
    const submit = (project: string, goal: string) => h.api('runs', { project, goal, criteria: '' })
    const [a, b] = await Promise.all([
      submit(projects[0].id, 'Blue'),
      submit(projects[1].id, 'Gold'),
    ])
    const c = await submit(projects[2].id, 'Pink')
    assert.equal(c.status, 'queued')
    assert.equal(h.jobs.length, 2)
    const extra = await submit(projects[2].id, 'Independent')
    assert.equal(extra.status, 'queued')
    await h.api('runs/' + extra.id, { action: 'cancel' })
    await h.api('projects/' + projects[2].id + '/settings', {
      profile: (await h.api('projects/inspect', { path: 'test/third' })).profile,
      base: h.head(),
    })
    let release!: () => void
    const both = new Promise<void>((resolve) => {
      release = resolve
    })
    let count = 0
    loop = listen(
      { url: h.url, secret },
      info,
      ctrl.signal,
      async (_, packet, signal) => {
        if (packet.editable[0] === 'verification.json') return proofResponse(packet.prompt)
        if (++count === 2) release()
        await Promise.race([
          both,
          once(signal, 'abort').then(() => {
            throw Error('aborted')
          }),
        ])
        const files = JSON.parse(packet.prompt.split('\n').at(-1)!)
        return {
          'index.html':
            files['index.html'] +
            examples.browser.addition +
            (packet.prompt.includes('Blue') ? '<!--blue-->' : '<!--gold-->'),
        }
      },
      50,
    )
    await Promise.all(h.jobs.map((j) => h.work(j)))
    const state = await h.state()
    assert.equal(count, 2)
    for (const [id, color] of [
      [a.id, 'blue'],
      [b.id, 'gold'],
    ]) {
      const r = state.runs.find((x) => x.id === id)!
      assert.equal(r.status, 'review', r.error)
      assert.ok(r.diff?.includes('<!--' + color + '-->'))
      assert.equal((await h.request('media/' + id + '/desktop-after.png')).status, 200)
    }
    assert.equal(h.jobs.length, 3)
    assert.equal(state.runs.find((r) => r.id === c.id)?.status, 'building')
    await h.api('runs/' + c.id, { action: 'cancel' })
    await Promise.all([a, b].map(({ id }) => h.api('runs/' + id, { action: 'approve' })))
    const publishers = h.jobs.filter((j) => j.role === 'publish')
    assert.equal(publishers.length, 2)
    await Promise.all(publishers.map((j) => h.work(j)))
    assert.equal(h.head('test/trails'), state.runs.find((r) => r.id === a.id)?.candidate)
    assert.equal(h.head('test/second'), state.runs.find((r) => r.id === b.id)?.candidate)
    assert.notEqual(h.head('test/trails'), h.head('test/second'))
    assert.equal(h.head('test/third'), state.runs.find((r) => r.id === c.id)?.base)
  },
)

test('machine capacity, pause, target changes, queue cancellation and revocation are independent', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (
    await post({ url: h.url, secret: code }, 'connect', { ...info, slots: 1 })
  ).json()
  const machine = (await h.state()).machines![0].id
  const target = { machine, agent: 'Codex' }
  await h.api('settings', { timeout: 7, target })
  const a = await h.api('projects', { path: 'test/trails' })
  const b = await h.api('projects', { path: 'test/second' })
  const submit = (project: string) => h.api('runs', { project, goal: 'Change', criteria: '' })
  const first = await submit(a.id)
  const second = await submit(b.id)
  assert.equal(second.status, 'queued')
  await h.api('runs/' + second.id, { action: 'cancel' })
  const retry = await submit(b.id)
  await h.api('runners/' + machine, { action: 'pause' })
  await h.api('settings', { timeout: 3, target: null })
  await h.api('runs/' + first.id, { action: 'cancel' })
  assert.equal(h.jobs.length, 1)
  await h.api('runners/' + machine, { action: 'resume' })
  assert.equal(h.jobs.length, 2)
  const next = (await h.state()).runs.find((r) => r.id === retry.id)!
  assert.deepEqual(next.target, target)
  assert.equal(next.timeout, 7)
  await h.api('settings', { timeout: 4, target })
  const third = await submit(a.id)
  assert.equal(third.status, 'queued')
  await post({ url: h.url, secret }, 'poll', info)
  assert.equal(h.jobs.length, 3)
  await h.api('runners/' + machine, { action: 'revoke' })
  assert.deepEqual(
    (await h.state()).runs.map((r) => r.status),
    ['failed', 'failed', 'cancelled', 'cancelled'],
  )
})

test('queued publication can be withdrawn and takes priority over new builds', async (t) => {
  const h = await harness()
  t.after(h.close)
  const prior = await h.seed()
  const start = async (path: string) =>
    h.api('runs', { project: (await h.api('projects', { path })).id, goal: 'Next', criteria: '' })
  const first = await start('test/second')
  const waiting = await start('test/third')
  const decide = (id: string, action: string) => h.api('runs/' + id, { action })
  await decide(prior.id, 'approve')
  assert.equal((await h.state()).runs.at(-1)?.status, 'publishQueued')
  await decide(prior.id, 'cancel')
  assert.equal((await h.state()).runs.at(-1)?.status, 'review')
  await decide(prior.id, 'approve')
  await decide(first.id, 'cancel')
  assert.equal(h.jobs.at(-1)?.role, 'publish')
  await h.work()
  assert.equal(h.head(), prior.candidate)
  assert.equal((await h.state()).runs.find((r) => r.id === waiting.id)?.status, 'building')
})

test('local feed uses available capacity, queues another project and stops jobs separately', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-parallel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const started: string[] = []
  const store = new Store(dir, async (p, _, __, signal) => {
    started.push(p.name)
    await once(signal, 'abort')
    throw Error('stopped')
  })
  const projects = ['North', 'South', 'West'].map((name) => {
    const path = join(dir, name)
    mkdirSync(path)
    writeFileSync(join(path, 'index.html'), '<title>' + name + '</title><h1>Hi</h1>')
    git(path, 'init', '-b', 'main')
    git(path, 'add', '.')
    git(
      path,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'Initial',
    )
    return store.add(path)
  })
  let port = 0
  const server = serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (req) => api(store, port).fetch(req),
  })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  t.after(() => {
    for (const ctl of store.active.values()) ctl.abort()
    server.close()
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  store.state.parallel = 2
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  let active = 'All projects'
  for (const name of ['North', 'South', 'West']) {
    if (name !== active) {
      await click('Switch project · ' + active)
      await click(name)
      active = name
    }
    await click('New task')
    assert.equal(await page.locator('.objective-project strong').innerText(), name)
    await page.getByLabel('What would you like to accomplish?').fill('Change ' + name)
    await click((name === 'West' ? 'Queue task' : 'Start task') + ' in ' + name)
    await page.getByText('Change ' + name, { exact: true }).waitFor()
  }
  await click('Project settings')
  await page.getByLabel('Parallel tasks', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await click('New task')
  const dependency = page.getByLabel('Task dependency', { exact: true })
  await dependency.selectOption({ label: 'After approval · Change West' })
  await page.getByText(/If the selected task is rejected/).waitFor()
  await page.keyboard.press('Escape')
  await click('Switch project · West')
  await click('All projects')
  assert.equal(await page.locator('.running').count(), 3)
  // Each reserved slot checks its pinned baseline before the builder starts.
  for (const name of ['North', 'South']) await page.getByText('Building · ' + name).waitFor()
  assert.deepEqual([...started].sort(), ['North', 'South'])
  await click('Activity')
  assert.equal(await page.locator('.list>div').count(), 3)
  await click('Insights')
  const total = page.locator('.insights > .metrics dd').first()
  assert.equal(await total.innerText(), '0 / 3')
  await click('Switch project · All projects')
  await click('West')
  assert.equal(await total.innerText(), '0 / 1')
  await page.locator('nav').getByRole('button', { name: 'Activity' }).click()
  assert.equal(await page.locator('.list>div').count(), 1)
  await page.getByRole('button', { name: /^Review feed/ }).click()
  assert.equal(await page.locator('.running').count(), 1)
  await click('Cancel')
  await page.getByText('Removed from queue').waitFor()
  assert.equal(store.state.runs[0].status, 'cancelled')
  await click('New task')
  await page.getByLabel('What would you like to accomplish?').fill('Try West')
  await click('Queue task in West')
  await page.getByText('Try West', { exact: true }).waitFor()
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 820 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '/tmp/slop-parallel-' + width + '.png' })
  }
  await click('Switch project · West')
  await click('All projects')
  await click('New task')
  await click('West')
  assert.equal(await page.locator('.objective-project strong').innerText(), 'West')
  assert.equal(await page.getByLabel('What would you like to accomplish?').count(), 1)
  await page.keyboard.press('Escape')
  await click('New task')
  await click('South')
  assert.equal(await page.locator('.objective-project strong').innerText(), 'South')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.scope-switch').innerText(), 'All projects')
  await page
    .locator('.running')
    .filter({ hasText: 'North' })
    .getByRole('button', { name: 'Stop' })
    .click()
  await page.getByText('Building · West').waitFor()
  assert.deepEqual([...started].sort(), ['North', 'South', 'West'])
  assert.equal(store.active.size, 2)
  const extra = store.start(projects[1].id, 'Independent', '')
  assert.equal(extra.status, 'queued')
  store.decide(extra.id, 'cancel', '')
  assert.equal(store.state.runs.at(-1)?.status, 'cancelled')
  const stale = store.start(projects[0].id, 'Stale', '')
  const done = store.execute(stale)
  git(projects[0].path, 'switch', '-c', 'elsewhere')
  store.decide(store.state.runs.find((r) => r.goal === 'Try West')!.id, 'cancel', '')
  await done
  assert.equal(stale.status, 'failed')
  assert.match(stale.error!, /branch changed while queued/)
  assert.deepEqual([...started].sort(), ['North', 'South', 'West'])
  for (const id of store.active.keys()) store.decide(id, 'cancel', '')
  // Wait for the aborted builders to finish persisting their final state before cleanup.
  await new Promise<void>((done) => setImmediate(done))
  assert.equal(store.active.size, 0)
})

test('hosted project limits, settings snapshots and dependencies survive queue transitions', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { code } = await h.api('runners/pair', {})
  await post({ url: h.url, secret: code }, 'connect', info)
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
  const path = 'test/trails'
  const { id: project } = await h.api('projects', { path })
  const { base, profile } = await h.api('projects/inspect', { path })
  const configure = (taskLimit: number, instructions: string) =>
    h.api('projects/' + project + '/settings', {
      profile: { ...profile, instructions },
      base,
      taskLimit,
    })
  const start = (goal: string, waitFor?: string) => h.api('runs', { project, goal, waitFor })
  await configure(1, 'First profile')
  const first = await start('One')
  const second = await start('Two')
  assert.equal(second.status, 'queued')
  const third = await start('Three', first.id)
  await configure(2, 'New profile')
  assert.equal(h.jobs.length, 2)
  const state = await h.state()
  for (const id of [first.id, second.id]) {
    const run = state.runs.find((r) => r.id === id)!
    assert.equal(run.status, 'building')
    assert.equal(run.buildProfile?.instructions, 'First profile')
  }
  await h.api('runs/' + first.id, { action: 'cancel' })
  assert.equal((await h.state()).runs.find((r) => r.id === third.id)?.status, 'cancelled')
  assert.equal(h.jobs.length, 2)
  await h.api('runs/' + second.id, { action: 'cancel' })
})

test('hosted dependencies wait for confirmed publication', async (t) => {
  const h = await harness()
  t.after(h.close)
  const prior = await h.seed()
  const next = await h.api('runs', { project: prior.project, goal: 'Follow up', waitFor: prior.id })
  assert.equal(next.status, 'queued')
  assert.equal(h.jobs.length, 1)
  await h.api('runs/' + prior.id, { action: 'approve' })
  assert.equal(h.jobs.at(-1)?.role, 'publish')
  await h.work()
  const released = (await h.state()).runs.find((r) => r.id === next.id)!
  assert.equal(released.status, 'building')
  assert.equal(released.base, prior.candidate)
  assert.deepEqual(released.dependsOn, [prior.id])
  await h.api('runs/' + next.id, { action: 'cancel' })
})
