import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { parseApproaches } from '../server/approaches.ts'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'
import { defaults } from '../src/team.ts'
import { fixture, goal } from './studio-fixture.ts'

const ideas = [
  {
    direction: 'Add a compact filter toggle above the list.',
    tradeoff: 'Keeps the form close but adds a control.',
    lookFor: 'The list shrinks in place.',
  },
  {
    direction: 'Give starred hikes their own tab.',
    tradeoff: 'A dedicated space costs a little height.',
    lookFor: 'A separate view opens with a count.',
  },
]
const response = JSON.stringify(ideas)
function setup(t: TestContext) {
  const f = fixture()
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  const input = {
    goal,
    criteria: 'Trail log',
    connection: 'Configured adapter',
    version: f.p.version ?? f.p.id,
  }
  const suggest = (signal = new AbortController().signal) =>
    f.store.suggestApproaches(f.p.id, input, signal)
  return { ...f, input, suggest }
}

test('Atlas accepts two concrete alternatives and rejects duplicate, malformed and oversized replies without echoing them', () => {
  assert.deepEqual(parseApproaches(response), ideas)
  for (const invalid of [
    'private.txt',
    JSON.stringify([ideas[0]]),
    JSON.stringify([...ideas, ideas[1]]),
    JSON.stringify([ideas[0], { ...ideas[1], direction: ideas[0].direction.toUpperCase() + '!' }]),
    JSON.stringify([ideas[0], { ...ideas[1], lookFor: ideas[0].lookFor }]),
    JSON.stringify([ideas[0], { ...ideas[1], tradeoff: '' }]),
    JSON.stringify([ideas[0], { ...ideas[1], direction: 'x'.repeat(401) }]),
    JSON.stringify([ideas[0], { ...ideas[1], edits: [{ path: 'private.txt' }] }]),
    response + ' '.repeat(8000),
  ]) {
    assert.throws(() => parseApproaches(invalid), /did not return two distinct approaches/)
  }
})

test('Atlas uses the selected lead and permitted project context without starting a build or saving a draft', async (t) => {
  const { store, builder, suggest, p, repo, builds, input } = setup(t)
  store.state.team = {
    ...defaults,
    Atlas: {
      ...defaults.Atlas,
      name: 'Iris',
      instructions: 'Keep the shape of the list.',
      connection: 'adapter',
    },
  }
  store.state.preferences = {
    [p.id]: {
      version: 1,
      rules: [{ id: crypto.randomUUID(), text: 'Avoid small touch targets.' }],
    },
  }
  const state = structuredClone(store.state)
  const refs = git(repo, 'show-ref')
  const prompts: string[] = []
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return response
  }
  assert.deepEqual(await suggest(), ideas)
  assert.equal(prompts.length, 1)
  assert.ok(prompts[0].startsWith('Iris · Lead'))
  assert.match(prompts[0], /Keep the shape of the list/)
  assert.doesNotMatch(prompts[0], /private.txt|hidden-context/)
  const data = JSON.parse(prompts[0].split('\n').at(-1)!)
  assert.equal(data.goal, goal)
  assert.equal(data.requiredText, input.criteria)
  assert.deepEqual(data.preferences, ['Avoid small touch targets.'])
  assert.deepEqual(Object.keys(data.sources), p.editable)
  assert.equal(store.occupiedSlots, 0)
  assert.deepEqual(store.state, state)
  assert.equal(git(repo, 'show-ref'), refs)
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.deepEqual(builds, [])
  input.connection = 'Claude Code · Subscription'
  await assert.rejects(suggest(), /settings changed/)
  assert.equal(prompts.length, 1)
})

test('Atlas respects capacity, releases the slot to waiting work and discards late results after cancellation or branch movement', async (t) => {
  const { store, builder, suggest, root, repo, p } = setup(t)
  const other = join(root, 'second')
  cpSync(repo, other, { recursive: true })
  const q = store.add(other)
  const controller = new AbortController()
  let release!: () => void
  builder.ask = async (prompt, signal) => {
    if (prompt.includes('Before implementation')) {
      await once(signal, 'abort')
      throw Error('Stopped')
    }
    await new Promise<void>((r) => {
      release = r
    })
    return response
  }
  const task = suggest(controller.signal)
  assert.equal(store.occupiedSlots, 1)
  await assert.rejects(suggest(), /busy/)
  await assert.rejects(
    store.suggestApproaches(
      q.id,
      { goal, criteria: '', connection: 'Configured adapter', version: q.version ?? q.id },
      controller.signal,
    ),
    /slots are busy/,
  )
  const next = store.start(q.id, goal, '')
  assert.equal(next.status, 'queued')
  const waiting = store.execute(next)
  controller.abort()
  release()
  await assert.rejects(task, /stopped/)
  assert.equal(store.occupiedSlots, 1)
  store.decide(next.id, 'cancel', '')
  await waiting
  assert.equal(store.occupiedSlots, 0)
  const stale = suggest()
  git(repo, 'switch', '-c', 'new-branch')
  release()
  await assert.rejects(stale, /changed/)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(
    store.state.runs.some((run) => run.project === p.id),
    false,
  )
})

async function open(t: TestContext) {
  const f = setup(t)
  let port = 0
  const server = serve({
    hostname: '127.0.0.1',
    port,
    fetch: (req) => api(f.store, port).fetch(req),
  })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing local server')
  port = address.port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:' + port)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  await button('New objective').click()
  await button('Explore').click()
  const first = page.getByLabel('First approach')
  const second = page.getByLabel('Second approach')
  const objective = page.getByLabel('What should change?')
  assert.equal(await button('Suggest approaches').isDisabled(), true)
  await objective.fill(goal)
  return { ...f, page, errors, button, first, second, objective }
}

test('Explore shows editable Atlas ideas, preserves manual input and submits only the two chosen directions', async (t) => {
  const { store, builder, page, button, first, second, errors } = await open(t)
  let calls = 0
  builder.ask = async (prompt) => {
    assert.match(prompt, /Propose two/)
    ++calls
    return calls === 2 ? 'invalid' : response
  }
  await first.fill('My own idea')
  await button('Suggest approaches').click()
  await page.getByText(ideas[0].tradeoff, { exact: false }).waitFor()
  assert.equal(await first.inputValue(), 'My own idea')
  assert.equal(await second.inputValue(), ideas[1].direction)
  await button('Use suggestion').click()
  assert.equal(await first.inputValue(), ideas[0].direction)
  await button('Suggest again').click()
  await page.getByRole('alert').waitFor()
  assert.equal(await second.inputValue(), ideas[1].direction)
  assert.equal(store.state.runs.length, 0)
  assert.equal(calls, 2)
  await page.setViewportSize({ width: 375, height: 812 })
  assert.equal(
    await page.locator('dialog').evaluate((el) => el.clientWidth >= el.scrollWidth),
    true,
  )
  await first.fill(ideas[1].direction)
  await button('Build alternatives').click()
  assert.equal(store.state.runs.length, 0)
  const edited = 'Put a blue toggle beside the heading.'
  await first.fill(edited)
  const submitted = page.waitForRequest((req) => req.url().endsWith('/api/runs'))
  await page.route('**/api/runs', (route) => route.fulfill({ json: { id: 'draft' } }))
  await button('Build alternatives').click()
  const body = (await submitted).postDataJSON()
  assert.deepEqual(body.directions, [edited, ideas[1].direction])
  assert.ok(!JSON.stringify(body).includes(ideas[1].tradeoff))
  assert.deepEqual(errors, [])
})

test('Explore cancels pending requests and ignores suggestions for an older objective', async (t) => {
  const { store, builder, button, first, second, objective, page } = await open(t)
  let calls = 0
  builder.ask = async (_, signal) => {
    ++calls
    if (calls === 3) return response
    await once(signal, 'abort')
    return response
  }
  await button('Suggest approaches').click()
  await page.waitForFunction(
    async () => (await (await fetch('/api/state')).json()).occupiedSlots === 1,
  )
  await button('Cancel suggestions').click()
  await button('Suggest approaches').waitFor()
  await page.waitForFunction(
    async () => (await (await fetch('/api/state')).json()).occupiedSlots === 0,
  )
  await button('Suggest approaches').click()
  await page.waitForFunction(
    async () => (await (await fetch('/api/state')).json()).occupiedSlots === 1,
  )
  await objective.fill('Change the heading')
  await page.waitForFunction(
    async () => (await (await fetch('/api/state')).json()).occupiedSlots === 0,
  )
  assert.equal(await second.inputValue(), '')
  await button('Suggest approaches').click()
  await page.getByText(ideas[1].lookFor, { exact: false }).waitFor()
  await first.fill('Manual version')
  await objective.fill('Try a different title')
  assert.equal(await first.inputValue(), 'Manual version')
  assert.equal(await second.inputValue(), '')
  assert.equal(store.state.runs.length, 0)
})
