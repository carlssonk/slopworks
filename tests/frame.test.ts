import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git, blob, propose } from '../server/git.ts'
import type { Builder } from '../server/builder.ts'

const stub: Builder = async (p, _run, start) => ({
  'site/style.css': blob(p.path, start, 'site/style.css').toString() + '\nh1{color:gold}',
})
async function fixture(t: TestContext, builder: Builder = stub) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'frame-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir, builder)
  await store.sample()
  const [run] = store.state.runs
  assert.equal(run.status, 'review', run.error)
  return { dir, store, run, project: store.project(run.project) }
}

test('captures are real, and the reviewed candidate merges exactly once', async (t) => {
  const { dir, run, project } = await fixture(t)
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.base)
  assert.equal(git(project.path, 'status', '--porcelain'), '')
  for (const device of ['desktop', 'mobile']) {
    const images = ['before', 'after'].map((side) =>
      readFileSync(join(dir, run.id, device + '-' + side + '.png')),
    )
    assert.ok(!images[0].equals(images[1]))
    assert.equal(images[0].readUInt32BE(16), device === 'desktop' ? 1280 : 390)
  }
  const restored = new Store(dir, stub)
  restored.decide(run.id, 'approve', '')
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.candidate)
  assert.equal(git(project.path, 'status', '--porcelain'), '')
  assert.throws(() => restored.decide(run.id, 'approve', ''))
})
test('uncommitted, switched and stale checkouts block approval', async (t) => {
  const { run, store, project: p } = await fixture(t)
  const merge = () => store.decide(run.id, 'approve', '')
  const file = join(p.path, 'site/style.css')
  const old = readFileSync(file)
  writeFileSync(file, 'body{color:red}')
  assert.throws(merge, /Uncommitted/)
  assert.equal(readFileSync(file, 'utf8'), 'body{color:red}')
  writeFileSync(file, old)
  git(p.path, 'switch', '-c', 'other')
  assert.throws(merge, /branch has changed/)
  git(p.path, 'switch', 'main')
  git(
    p.path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'Concurrent work',
  )
  assert.throws(merge, /branch has changed/)
  assert.equal(run.status, 'review')
})
test('edits outside the contract cannot be staged, failure leaves review intact', async (t) => {
  const { run, store, project } = await fixture(t)
  assert.throws(
    () => propose(project, run, run.base, { '../hello.css': 'body {}' }),
    /Invalid edit/,
  )
  assert.throws(
    () => propose(project, run, run.base, { '.frame/project.yaml': 'name: X' }),
    /Invalid edit/,
  )
  const next = store.start(
    project.id,
    run.goal,
    'phrase that is not present',
    run.id,
    'Adjust color',
  )
  await store.execute(next)
  assert.match(next.error!, /missing required text/)
  assert.equal(run.status, 'review')
  assert.throws(() => store.decide(next.id, 'approve', ''))
  store.decide(run.id, 'reject', 'Too bright')
  assert.equal(store.run(run.id).reason, 'Too bright')
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.base)
})
test('stopping an active run releases the runner without side effects', async (t) => {
  const { run, store, project } = await fixture(t)
  store.decide(run.id, 'reject', 'Try again')
  const next = store.start(project.id, 'One', '')
  const executing = store.execute(next)
  assert.throws(() => store.start(project.id, 'Two', ''), /busy/)
  store.decide(next.id, 'cancel', '')
  await executing
  assert.equal(next.status, 'cancelled')
  assert.equal(store.current, undefined)
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.base)
})
test('a second static repository uses its own rules and rejects identical screenshots', async (t) => {
  const { store, dir } = await fixture(t, async () => ({
    'index.html': '<h1>Another page</h1><!-- invisible -->',
  }))
  const path = join(dir, 'portfolio')
  mkdirSync(join(path, '.frame'), { recursive: true })
  writeFileSync(
    join(path, '.frame/project.yaml'),
    'name: Portfolio\nentry: index.html\neditable: [index.html]\nvisible: [h1]',
  )
  writeFileSync(join(path, 'index.html'), '<h1>Another page</h1>')
  git(path, 'init', '-b', 'main')
  git(path, 'add', '.')
  git(
    path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Portfolio',
  )
  const p = store.add(path)
  const r = store.start(p.id, 'Demonstrate a visible change', '')
  await store.execute(r)
  assert.match(r.error!, /identical/)
  assert.equal(r.status, 'failed')
})

test('browser can compare, redirect, approve and start another objective', async (t) => {
  const { store, run, project } = await fixture(t)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  if (typeof address === 'string' || !address) throw new Error('No local test port')
  port = address.port
  const url = 'http://127.0.0.1:' + port
  assert.equal(
    (
      await fetch(url + '/api/settings', {
        method: 'POST',
        headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
        body: '{"timeout":4}',
      })
    ).status,
    403,
  )
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(12000)
  await page.goto(url)
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Split')
  await page.getByRole('slider').fill('64')
  assert.equal(await page.locator('.wire').evaluate((e) => (e as HTMLElement).style.left), '64%')
  await click('Mobile')
  await click('Expand comparison')
  await page.keyboard.press('Escape')
  await click('After')
  await click('Redirect')
  await page.getByRole('textbox').fill('Make the heading golden')
  await click('Start revision')
  await page.getByText('Make the heading golden', { exact: true }).waitFor()
  assert.equal(run.status, 'revised')
  const revision = store.state.runs[0]
  assert.equal(revision.revision, 2)
  await click('Approve')
  await click('Merge locally')
  await page.getByText('All caught up').waitFor()
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), revision.candidate)
  await click('Agents')
  await page.getByRole('spinbutton').fill('4')
  await click('Save settings')
  await page.getByText('Settings saved').waitFor()
  assert.equal(store.state.timeout, 4)
  await page.setViewportSize({ width: 375, height: 720 })
  await page.getByRole('button', { name: /Review feed/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  store.builder = async () => ({
    'site/style.css': 'h1 {color:red} nav {display:flex;flex-wrap:wrap}',
  })
  await click('New objective')
  await page.getByLabel('What should change?').fill('Make the title red')
  await click('Start with Codex')
  await page.getByRole('heading', { name: 'Make the title red' }).waitFor()
  await click('Reject')
  await page.getByRole('textbox').fill('Keep the original color')
  await click('Reject change')
  await page.getByText('All caught up').waitFor()
  assert.equal(store.state.runs[0].status, 'rejected')
  assert.deepEqual(errors, [])
})

test('changing editable files requires explicit project reload', async (t) => {
  const { store, run, project } = await fixture(t)
  assert.throws(() => store.reload(project.id), /pending review/)
  store.decide(run.id, 'reject', 'Change scope')
  const file = join(project.path, '.frame/project.yaml')
  writeFileSync(file, readFileSync(file, 'utf8').replace('  - site/index.html\n', ''))
  git(
    project.path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-am',
    'Restrict edits',
  )
  assert.throws(() => store.start(project.id, 'Restyle', ''), /file list changed/)
  assert.deepEqual(store.reload(project.id).editable, ['site/style.css'])
})
