import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git, blob } from '../server/git.ts'
import { codex } from '../server/builder.ts'
import { nextDaily } from '../server/autonomy.ts'
import { fixture, goal, fix, suggestion } from './autonomy-fixture.ts'
import { renderer } from './split-fixture.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
function setup(t: TestContext, now?: () => number) {
  const f = fixture({ now })
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  return f
}
test('Autonomy starts with a standing goal in the UI, finds a real defect and leaves a single verified change for approval', async (t) => {
  const { store, repo, prompts } = setup(t)
  const initial = git(repo, 'rev-parse', 'HEAD')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing local port')
  port = address.port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await click('Agents')
  await click('Autonomy')
  await page.getByLabel('What should the agent improve?').fill(goal)
  await page.locator('.auto-scope input').first().check()
  assert.equal(await page.locator('.auto-files input:checked').count(), 2)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByRole('combobox').selectOption('daily')
  await page.locator('input[type=datetime-local]').fill('2099-06-15T12:15')
  await click('Schedule daily sessions')
  await page.getByText(/Next window/).waitFor()
  await click('Pause')
  await click('Resume')
  await click('Stop')
  await page.getByText('Stopped', { exact: true }).waitFor()
  assert.equal(prompts.length, 0)
  await click('Use again')
  await click('Start session')
  await page.getByRole('button', { name: 'View change' }).waitFor({ timeout: 120000 })
  const [session] = store.autonomy.data.sessions
  const [run] = store.state.runs
  assert.equal(session.calls, 3)
  assert.equal(prompts.length, 3)
  assert.ok(prompts[0].includes(goal))
  assert.ok(!prompts[0].includes(fix.goal))
  assert.equal(run.goal, fix.goal)
  assert.equal(run.autonomy, session.id)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.feature!.requirements[0].label, fix.test)
  assert.equal(session.findings[0].ideas[1].reason, 'Needs owner judgment.')
  assert.equal(blob(repo, run.candidate!, 'weather.js').toString(), renderer)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), initial)
  await click('Dismiss idea')
  await page.getByText('Dismissed · ' + suggestion.goal).waitFor()
  await click('View change')
  await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  assert.equal(await page.locator('article.review').count(), 1)
  await click('Autonomy · External agent')
  await page.getByText(fix.evidence, { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  store.decide(run.id, 'approve', '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
})
test('Autonomy skips pending reviews and continues on the next project within shared limits', async (t) => {
  const { store, p, another, create, builder } = setup(t)
  const second = another()
  const held = store.start(p.id, 'Manual review', '')
  held.status = 'review'
  store.active.delete(held.id)
  builder.ask = async () => '[]'
  create()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions[0].calls, 0)
  assert.match(store.autonomy.data.sessions[0].reason, /Pending review/)
  create({ pending: 2 })
  await store.autonomy.tick()
  const session = store.autonomy.data.sessions[0]
  assert.match(session.findings[0].note, /busy/)
  assert.equal(session.findings[1].project, second.id)
  assert.equal(session.calls, 1)
  assert.equal(session.objectives, 0)
  assert.equal(store.occupiedSlots, 0)
})
test('Autonomy filters private context, disallows permission changes and remembers dismissed and rejected ideas', async (t) => {
  const { store, p, settings, create, builder } = setup(t)
  const scope = settings().projects[0]
  assert.throws(() => create({ projects: [{ ...scope, files: ['secret.txt'] }] }), /permissions/)
  store.state.preferences = {
    [p.id]: { version: 1, rules: [{ id: 'one', text: 'private preference' }] },
  }
  const prompts: string[] = []
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify([suggestion, { ...fix, file: 'secret.txt' }])
  }
  create({ projects: [{ ...scope, files: ['weather.js'] }] })
  await store.autonomy.tick()
  const found = store.autonomy.data.sessions[0].findings[0]
  assert.equal(store.state.runs.length, 0)
  assert.doesNotMatch(prompts[0], /North Coast|private preference/)
  assert.match(found.ideas.find((i) => i.file === 'secret.txt')!.reason, /Outside/)
  store.autonomy.control({
    action: 'dismiss',
    id: found.ideas.find((i) => i.file === 'weather.js')!.id,
  })
  const manual = store.start(p.id, fix.goal, '')
  manual.status = 'rejected'
  manual.reason = 'Keep the old controls.'
  store.active.delete(manual.id)
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify([fix, { ...suggestion, confidence: 3 }])
  }
  create({ inputs: ['preferences', 'decisions'] })
  await store.autonomy.tick()
  assert.match(prompts[1], /private preference/)
  assert.match(prompts[1], /Keep the old controls/)
  assert.equal(store.autonomy.data.sessions[0].findings[0].ideas.length, 0)
  assert.equal(store.state.runs.length, 1)
})
test('Autonomy reserves discovery before dispatch and rejects duplicate wakeups, manual races and replay after a restart', async (t) => {
  const { store, create, p, root, builder } = setup(t)
  let calls = 0
  const gate = deferred<string>()
  builder.ask = async () => {
    calls++
    return gate.promise
  }
  const plan = create()
  const task = store.autonomy.tick()
  assert.equal(store.occupiedSlots, 1)
  assert.equal(JSON.parse(readFileSync(store.file, 'utf8')).autonomy.sessions[0].calls, 1)
  assert.throws(() => store.start(p.id, goal, ''), /busy/)
  store.autonomy.control({ action: 'create', settings: plan })
  await store.autonomy.tick()
  const dir = join(root, 'restart')
  cpSync(store.file, join(dir, 'state.json'))
  const restart = new Store(dir, builder)
  await restart.autonomy.tick()
  assert.match(restart.autonomy.data.sessions[0].reason, /restart/)
  assert.equal(calls, 1)
  store.autonomy.control({ action: 'stop', id: plan.id })
  gate.resolve(JSON.stringify([fix]))
  await task
  assert.match(store.autonomy.data.sessions[0].reason, /Stopped/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(store.occupiedSlots, 0)
})
test('A stop during implementation cancels the session and prevents late commits', async (t) => {
  const { store, create, builder, repo } = setup(t)
  const entered = deferred<void>()
  store.builder = Object.assign(
    async () => {
      entered.resolve()
      await wait(20)
      return { 'weather.js': renderer }
    },
    { ask: builder.ask },
  )
  create()
  const task = store.autonomy.tick()
  await entered.promise
  store.decide(store.state.runs[0].id, 'cancel', '')
  await task
  assert.equal(store.state.runs[0].status, 'cancelled')
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
  assert.equal(store.autonomy.data.plans[0].stopped, true)
  assert.equal(store.occupiedSlots, 0)
})
test('Scheduled work uses local time, skips missed windows, waits for capacity and never changes connection', async (t) => {
  let now = Date.parse('2026-03-28T07:00Z')
  const { store, create, prompts, builder } = setup(t, () => now)
  const at = '2026-03-28T09:00'
  const plan = create({ when: 'daily', at })
  assert.equal(store.autonomy.data.plans[0].next, Date.parse('2026-03-28T08:00Z'))
  assert.equal(
    nextDaily(at, plan.zone, Date.parse('2026-03-28T08:01Z')),
    Date.parse('2026-03-29T07:00Z'),
  )
  assert.equal(nextDaily('2026-03-28T02:30', plan.zone, now), Date.parse('2026-03-30T00:30Z'))
  now = Date.parse('2026-03-28T08:08Z')
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /expired/)
  store.autonomy.control({ action: 'pause', id: plan.id })
  now = Date.parse('2026-03-29T07:00Z')
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  store.autonomy.control({ action: 'resume', id: plan.id })
  store.active.set('other', new AbortController())
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  store.active.delete('other')
  store.builder = codex
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /unavailable/)
  assert.equal(prompts.length, 0)
  store.builder = builder
  builder.ask = async () => '[]'
  create({ when: 'available' })
  await store.autonomy.tick()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 3)
  assert.equal(store.autonomy.data.sessions[0].calls, 1)
})
test('Autonomy enforces time and call budgets, and cannot edit files outside the owner selection', async (t) => {
  let now = Date.now()
  const { store, create, prompts, settings, builder, repo } = setup(t, () => now)
  create({ calls: 1 })
  await store.autonomy.tick()
  assert.equal(prompts.length, 1)
  assert.match(store.autonomy.data.sessions[0].reason, /Too few/)
  assert.equal(store.state.runs.length, 0)
  builder.ask = async () => {
    now += 61000
    return JSON.stringify([fix])
  }
  create({ minutes: 1 })
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /Time budget/)
  builder.ask = async () => JSON.stringify([fix])
  store.builder = Object.assign(async () => ({ 'index.html': 'unauthorized' }), {
    ask: builder.ask,
  })
  create({ projects: [{ ...settings().projects[0], files: ['weather.js'] }] })
  await store.autonomy.tick()
  assert.match(store.state.runs[0].error!, /Invalid edit/)
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
  assert.throws(() => store.decide(store.state.runs[0].id, 'approve', ''))
})

test('A malformed browser plan must respect a zero retry budget', async (t) => {
  const { store, create, builder, prompts, repo } = setup(t)
  const ask = builder.ask!
  builder.ask = async (prompt, signal) =>
    prompt.startsWith('Discover') ? ask(prompt, signal) : 'bad demo'
  create({ retries: 0 })
  const base = git(repo, 'rev-parse', 'HEAD')
  await store.autonomy.tick()
  const run = store.state.runs[0]
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Retry limit/)
  assert.equal(store.autonomy.data.sessions[0].calls, 3)
  assert.equal(store.autonomy.data.sessions[0].retries, 0)
  assert.equal(prompts.length, 2)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('Autonomy expires a missed one-time session and never queues a late discovery', async (t) => {
  let now = Date.parse('2026-03-28T07:00Z')
  const { store, create, prompts } = setup(t, () => now)
  create({ when: 'once', at: '2026-03-28T09:00' })
  now = Date.parse('2026-03-28T08:01Z')
  store.active.set('other', new AbortController())
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 0)
  now += 5 * 60000
  store.active.clear()
  await store.autonomy.tick()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  assert.match(store.autonomy.data.sessions[0].reason, /expired/)
  assert.equal(prompts.length, 0)
})

test('One autonomy session produces independent evidence on two projects in sequence', async (t) => {
  const { store, another, create } = setup(t)
  another()
  create({ pending: 2, objectives: 2, calls: 6 })
  await store.autonomy.tick()
  const [session] = store.autonomy.data.sessions
  assert.equal(session.calls, 6)
  assert.equal(session.objectives, 2)
  assert.equal(store.state.runs.length, 2)
  for (const run of store.state.runs) {
    assert.equal(run.status, 'review', run.error)
    assert.equal(run.autonomy, session.id)
    assert.equal(git(store.project(run.project).path, 'rev-parse', 'HEAD'), run.base)
    assert.ok(run.checks?.length)
  }
  assert.equal(store.occupiedSlots, 0)
})
