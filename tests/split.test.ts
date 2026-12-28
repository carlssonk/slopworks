import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { blob, git } from '../server/git.ts'
import { busy, type Run } from '../src/model.ts'
import { broken, controls, fixture, goal, plan, renderer } from './split-fixture.ts'

function setup(t: TestContext, opts?: Parameters<typeof fixture>[0]) {
  const f = fixture(opts)
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  return f
}
async function done(run: Run) {
  for (let i = 0; i < 1800 && busy(run); i++) await wait(50)
  assert.ok(!busy(run), 'Run timed out')
}

test('Split detects an incompatible interface, routes the one correction to its owner and repeats checks and review', async (t) => {
  // The control works with a stub and the renderer works for its own spelling.
  const toggle = { setAttribute() {}, onclick: () => {} }
  const storage = new Map()
  const modes: string[] = []
  runInNewContext(controls.split('<script>')[1].split('</script>')[0], {
    document: { querySelector: () => toggle },
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    renderWeather: (mode: string) => modes.push(mode),
  })
  toggle.onclick()
  assert.deepEqual(modes, ['clear', 'rain'])
  assert.equal(storage.get('weather'), 'rain')
  const sky = { textContent: '' }
  runInNewContext(broken + "\nrenderWeather('rainy')", { document: { querySelector: () => sky } })
  assert.equal(sky.textContent, 'Rain enabled')
  const { store, start, calls, peak, reviews, repo } = setup(t, { broken: true })
  const run = start()
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(peak(), 2)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(reviews.length, 2)
  assert.match(reviews[0], /Feature step 2 failed/)
  assert.match(reviews[1], /rain/)
  assert.equal(calls.length, 3)
  assert.match(calls[2], /builder 2/)
  assert.doesNotMatch(calls[0], /Weather renderer/)
  assert.doesNotMatch(calls[1], /North Coast/)
  const studio = run.studio!
  assert.equal(studio.split?.correctedBy, 2)
  assert.deepEqual(
    studio.assignments.filter((a) => a.stage === 'verify').map((a) => a.state),
    ['failed', 'complete'],
  )
  assert.equal(studio.reviewedSha, studio.split!.integrated)
  assert.equal(blob(repo, run.candidate!, 'weather.js').toString(), renderer)
  assert.equal(blob(repo, run.candidate!, 'index.html').toString(), controls)
  const [a, b] = studio.split!.plan!.parts
  for (const part of [a, b]) {
    assert.throws(() => store.decide(part.id, 'approve', ''), /Unknown run/)
    assert.throws(() => store.evidence(part.id))
  }
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
  const combined = run.candidate
  run.candidate = a.sha
  assert.throws(() => store.decide(run.id, 'approve', ''), /integrated/)
  run.candidate = combined
  store.decide(run.id, 'approve', '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), combined)
  assert.throws(() => store.decide(run.id, 'approve', ''))
})

test('Split serializes shared ownership, passes the dependency and stops after one unresolved merge across retries', async (t) => {
  const { store, start, builder, repo } = setup(t)
  const shared = structuredClone(plan)
  shared.parts[1].files = ['index.html']
  builder.ask = async () => JSON.stringify(shared)
  const calls: string[] = []
  store.builder = Object.assign(
    async (_p: unknown, r: Run) => {
      calls.push(r.direction!)
      return {
        'index.html':
          calls.length === 1
            ? 'left\n'
            : calls.length === 2
              ? 'right\n'
              : '<<<<<<< left\n=======\n>>>>>>> right',
      }
    },
    { ask: builder.ask },
  )
  const run = start()
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Builders 1 and 2 have conflicting edits in index.html/)
  assert.equal(run.studio!.split!.plan!.order, 'sequence')
  assert.match(calls[1], /left/)
  assert.match(calls[2], /builder 1/)
  assert.equal(run.candidate, undefined)
  assert.throws(() => store.decide(run.id, 'approve', ''))
  store.decide(run.id, 'retry', '')
  const retry = store.state.runs[0]
  await done(retry)
  assert.match(retry.error!, /already used/)
  assert.equal(calls.length, 3)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
})

test('Split isolates file access and restores the good contribution after restart with one slot', async (t) => {
  const { store, start, builder, calls, root, peak } = setup(t)
  store.state.parallel = 1
  const run = start()
  store.builder = Object.assign(
    async (...args: Parameters<typeof builder>) => {
      const edits = await builder(...args)
      if (args[0].editable.includes('weather.js')) return { 'index.html': 'unauthorized' }
      return edits
    },
    { ask: builder.ask },
  )
  await store.execute(run)
  assert.match(run.error!, /outside assigned files/)
  assert.equal(peak(), 1)
  const saved = run.studio!.split!.plan!.parts[0]
  assert.equal(saved.state, 'ready')
  assert.equal(run.candidate, undefined)
  const restart = new Store(root, builder)
  restart.decide(run.id, 'retry', '')
  const retry = restart.state.runs[0]
  await done(retry)
  assert.equal(retry.status, 'review', retry.error)
  assert.deepEqual(retry.studio!.split!.plan!.parts[0], saved)
  assert.equal(calls.length, 3)
  assert.match(calls[2], /builder 2/)
  assert.equal(retry.studio!.split!.plan!.parts[1].attempt, 2)
})

test('Split in the local UI offers Solo explicitly, then delivers one integrated review', async (t) => {
  const { store, builder, repo } = setup(t)
  const ask = builder.ask!
  builder.ask = async () => JSON.stringify({ solo: 'The work is tightly coupled.' })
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(60000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('http://127.0.0.1:' + port)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  await button('New objective').click()
  await button('Split').click()
  const field = page.getByLabel('What should change?')
  await field.fill(goal)
  assert.ok(await page.locator('dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await Promise.all([page.waitForResponse('**/api/runs'), button('Start split').click()])
  await done(store.state.runs[0])
  assert.equal(store.state.runs[0].studio?.split?.soloReason, 'The work is tightly coupled.')
  await button('Activity').click()
  await button('Try Solo').click()
  assert.equal(await field.inputValue(), goal)
  assert.equal(await button('Solo').getAttribute('aria-pressed'), 'true')
  builder.ask = ask
  await button('Split').click()
  await Promise.all([page.waitForResponse('**/api/runs'), button('Start split').click()])
  await done(store.state.runs[0])
  const run = store.state.runs[0]
  assert.equal(run.status, 'review', run.error)
  await button('Approve').waitFor()
  assert.equal(await page.locator('article.review').count(), 1)
  await button('Split · Reviewed together').click()
  await page.getByText(plan.interface, { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('button', { name: 'Approve', exact: true }).count(), 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
  assert.deepEqual(errors, [])
})

test('Split resolves a shared edit once and still requires the combined demo to pass', async (t) => {
  const { store, start, builder, repo, reviews } = setup(t)
  const shared = structuredClone(plan)
  shared.parts[1].files.push('index.html')
  shared.integrator = 2
  const ask = builder.ask!
  let count = 0
  store.builder = Object.assign(
    async (_p: unknown, r: Run): Promise<Record<string, string>> => {
      count++
      if (count === 1) return { 'index.html': controls }
      if (count === 2)
        return {
          'index.html': controls.replace('Rain</button>', 'Toggle rain</button>'),
          'weather.js': broken,
        }
      assert.match(r.direction!, /builder 2/)
      return { 'index.html': controls.replace('Rain</button>', 'Rain mode</button>') }
    },
    {
      ask: async (...args: Parameters<typeof ask>) =>
        args[0].startsWith('Atlas') ? JSON.stringify(shared) : ask(...args),
    },
  )
  const run = start()
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Feature step 2 failed/)
  assert.equal(reviews.length, 1)
  assert.deepEqual(run.studio!.split!.conflicts, ['index.html'])
  assert.equal(run.studio!.split!.correctedBy, 2)
  assert.equal(count, 3)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
  assert.throws(() => store.decide(run.id, 'approve', ''))
})

test('Split refuses an unauthorized plan before dispatch and rejects a replaced private ref', async (t) => {
  const { store, start, builder, calls, repo } = setup(t)
  const ask = builder.ask!
  const invalid = structuredClone(plan)
  invalid.parts[0].files.push('private.txt')
  builder.ask = async () => JSON.stringify(invalid)
  const rejected = start()
  await store.execute(rejected)
  assert.match(rejected.error!, /permitted files/)
  assert.equal(calls.length, 0)
  builder.ask = ask
  store.state.parallel = 1
  const run = start()
  store.builder = Object.assign(
    async (...args: Parameters<typeof builder>) => {
      const edits = await builder(...args)
      if (args[0].editable.includes('weather.js')) {
        const part = run.studio!.split!.plan!.parts[0]
        git(repo, 'update-ref', 'refs/slopworks/' + part.id, run.base)
      }
      return edits
    },
    { ask },
  )
  await store.execute(run)
  assert.match(run.error!, /Missing or changed part/)
  assert.equal(run.status, 'failed')
  assert.equal(run.candidate, undefined)
  assert.throws(() => store.decide(run.id, 'approve', ''))
})

test('Stopping Split withdraws a queued part and discards late edits', async (t) => {
  const { store, start, builder, repo } = setup(t)
  store.state.parallel = 1
  const run = start()
  let calls = 0
  store.builder = Object.assign(
    async () => {
      calls++
      store.decide(run.id, 'cancel', '')
      return { 'index.html': controls }
    },
    { ask: builder.ask },
  )
  await store.execute(run)
  assert.equal(calls, 1)
  assert.equal(run.status, 'cancelled')
  assert.equal(store.occupiedSlots, 0)
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
})
