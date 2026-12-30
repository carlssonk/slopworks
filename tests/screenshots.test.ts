import { chooseExtras } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { instructions, type Builder } from '../server/builder.ts'
import { challenge } from '../server/objective.ts'
import { git } from '../server/git.ts'
import { fixture } from './trail-fixture.ts'
import type { Run } from '../src/model.ts'

const goal = 'Bring the landscape into focus'
const review = { verdict: 'clear', finding: 'Title is readable.', check: 'Check at dusk.' }
test('challenge requires the ID from the matched screenshots', async () => {
  const signal = new AbortController().signal
  const run = { goal, screenshots: true } as Run
  for (const code of ['12345', '54321', undefined]) {
    const result = await challenge(
      run,
      async (prompt, _signal, effort, schema, image) => {
        assert.equal(image, 'matched')
        assert.equal(effort, 'high')
        assert.ok(JSON.stringify(schema).includes('"code"'))
        assert.doesNotMatch(prompt, /12345/)
        return JSON.stringify({ ...review, code })
      },
      signal,
      async () => ({ image: 'matched', code: '12345' }),
    )
    if (code === '12345') assert.deepEqual(result, review)
    else assert.equal(result?.verdict, 'unavailable')
  }
})

test('Preview is local until shared, pins the same pixels through submission and never trusts an unconfirmed challenge', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-preview-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const calls: (string | undefined)[] = []
  let path = ''
  const builder: Builder = async (...args) => {
    path = args[4]!
    assert.match(instructions(...args), /original desktop and mobile/)
    calls.push(readFileSync(path).toString('base64'))
    return { 'site/style.css': readFileSync('sample/editorial.css', 'utf8') }
  }
  builder.ask = async (prompt, _signal, _effort, _schema, image) => {
    calls.push(image)
    if (prompt.includes('Independently attempt'))
      return JSON.stringify({ ...review, code: '00000' })
    return JSON.stringify({
      goal,
      assumption: 'Keep the title',
      questions: [],
    })
  }
  const store = new Store(root, builder)
  await store.sample()
  const p = store.state.projects[0]
  store.decide(store.state.runs[0].id, 'reject', 'Keep original')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(25000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  await button('New task').click()
  await page.getByLabel('Planning message').fill(goal)
  await page.getByText('Add evidence').click()
  await button('Preview app').click()
  const img = page.getByAltText('Original app on desktop and mobile')
  await img.evaluate((el: HTMLImageElement) => el.decode())
  const url = await img.getAttribute('src')
  const id = url!.split('/').pop()!
  const base = git(p.path, 'rev-parse', 'HEAD')
  const original = store.screenshots.get(id, p, store.agent, base)
  assert.match(original, /^iVBOR/)
  assert.throws(() => store.screenshots.get(id, p, 'Other', base), /preview expired/)
  assert.throws(() => store.screenshots.get(id, { ...p }, store.agent, base), /preview expired/)
  assert.throws(() => store.screenshots.get(id, p, store.agent, 'changed'), /preview expired/)
  assert.equal(calls.length, 0)
  const share = page.getByLabel(/Share screenshots with/)
  assert.equal(await share.isChecked(), false)
  await button('More planning options').click()
  await button('Improve prompt').click()
  await button('Keep original').click()
  assert.deepEqual(calls, [undefined])
  await share.check()
  await button('More planning options').click()
  await button('Improve prompt').click()
  await button('Use prompt').click()
  assert.ok(calls[1] === original)
  assert.ok(await page.locator('main.task-page').evaluate((el) => el.scrollWidth <= el.clientWidth))
  const when = page.getByLabel('When', { exact: true })
  await when.selectOption('once')
  await page.locator('[name=at]').fill('2099-01-15T10:00')
  await button('Schedule task').click()
  await page.getByText(/Screenshots are tied/).waitFor()
  assert.equal(store.autonomy.data.plans.length, 0)
  await when.selectOption('now')
  await chooseExtras(page, ['challenge'])
  await button('Start task').click()
  await button('Approve').waitFor()
  const run = store.state.runs[0]
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.screenshots, true)
  assert.equal(run.challenge?.verdict, 'unavailable')
  assert.equal(calls.length, 4)
  assert.ok(calls[2] === original)
  assert.match(calls[3]!, /^iVBOR/)
  assert.ok(calls[3] !== original)
  assert.ok(!existsSync(path))
  assert.throws(() => store.screenshots.get(id, p, store.agent, base), /preview expired/)
  assert.doesNotMatch(readFileSync(store.file, 'utf8'), new RegExp('iVBORw0KGgo|' + id))
})

test('a moved branch invalidates preview sharing before any model request or run', async (t) => {
  const { root, store, p, repo } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const signal = new AbortController().signal
  let calls = 0
  store.builder.ask = async () => {
    calls++
    return ''
  }
  const version = p.version ?? p.id
  const agent = store.agent
  const { id: screenshot } = await store.previewApp(p.id, version, agent, signal)
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'Move branch',
  )
  await assert.rejects(
    store.refine(
      p.id,
      {
        goal,
        criteria: '',
        agent,
        version,
        screenshot,
        answers: [],
        interview: false,
        evidence: '',
      },
      signal,
    ),
    /preview expired/,
  )
  assert.throws(
    () => store.start(p.id, goal, '', undefined, undefined, { screenshot }),
    /preview expired/,
  )
  assert.equal(calls, 0)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(store.state.runs.length, 0)
})
