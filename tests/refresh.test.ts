import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { git, blob, reapply } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { harness } from './cloud-harness.ts'
import { revisionHistory } from '../src/revisions.ts'

function commit(path: string) {
  git(path, 'add', '.')
  git(
    path,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Owner update',
  )
  return git(path, 'rev-parse', 'HEAD')
}

test('moved branch offers a new verified revision without generating edits or publishing', async (t) => {
  const h = await harness()
  const browser = await chromium.launch()
  t.after(async () => {
    await browser.close()
    await h.close()
  })
  mkdirSync(join(h.repo, '.slopworks'))
  writeFileSync(join(h.repo, '.slopworks', 'project.yaml'), 'legacy')
  commit(h.repo)
  git(h.repo, 'push', h.remote, 'main')
  const old = await h.seed()
  const route = 'runs/' + old.id
  await assert.rejects(h.api(route, { action: 'refresh' }), /No branch update/)
  git(h.repo, 'rm', '.slopworks/project.yaml')
  const head = commit(h.repo)
  git(h.repo, 'push', h.remote, 'main')
  await assert.rejects(h.api(route, { action: 'approve' }), /Branch changed/)
  await assert.rejects(h.api(route, { action: 'redirect', reason: 'Adjust' }), /Branch changed/)
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(10000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Approve')
  const modal = page.getByRole('dialog', { name: 'Branch changed' })
  await modal.waitFor()
  assert.ok((await modal.innerText()).includes(head.slice(0, 8)))
  assert.equal(await modal.getByText('Publish to GitHub').count(), 0)
  assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth))
  if (process.env.SLOPWORKS_SCREENSHOTS) await page.screenshot({ path: '/tmp/slop-refresh.png' })
  await click('Update review')
  await page.getByText('Review update requested').waitFor()
  assert.equal(h.jobs.length, 2)
  assert.equal(h.jobs[1].role, 'build')
  await assert.rejects(h.api(route, { action: 'refresh' }))
  await h.work()
  const state = await h.state()
  const [next, previous] = state.runs
  assert.equal(previous.status, 'revised')
  assert.equal(next.status, 'review', next.error)
  assert.equal(next.base, head)
  assert.equal(next.diff, old.diff)
  assert.equal(next.parent, old.id)
  assert.notEqual(next.candidate, old.candidate)
  assert.equal(next.target, undefined)
  assert.equal(next.criteria, old.criteria)
  assert.equal(next.refresh, true)
  assert.equal(h.head(), head)
  assert.deepEqual(
    revisionHistory(next, state.runs).map((r) => r.id),
    [next.id, old.id],
  )
  for (const id of [next.id, old.id])
    assert.equal((await h.request('media/' + id + '/mobile-after.webm')).status, 200)
  await page
    .getByText(/Reverified against/)
    .first()
    .waitFor()
  await click('Approve')
  await click('Publish to GitHub')
  await page.getByText('Approval recorded. Checking the remote branch.').waitFor()
  await h.work()
  assert.equal(h.head(), next.candidate)
  assert.equal(git(h.remote, 'rev-parse', 'main^'), head)
  assert.equal(git(h.remote, 'ls-tree', '--name-only', 'main'), 'index.html')
})

test('local refresh merges independent lines and preserves the original review on conflict', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-refresh-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new Store(dir, async () => {
    throw Error('must not call the builder')
  })
  const repo = join(dir, 'site')
  mkdirSync(repo)
  const file = join(repo, 'index.html')
  const original = '<h1>Title</h1>\n<p>Content</p>\n<footer>Old</footer>\n'
  writeFileSync(file, original)
  git(repo, 'init', '-b', 'main')
  commit(repo)
  const project = store.add(repo)
  const run = store.start(project.id, 'Change title', 'New title', undefined, undefined, {
    sample: true,
  })
  await store.execute(run, { 'index.html': original.replace('Title', 'New title') })
  assert.equal(run.status, 'review', run.error)
  writeFileSync(file, original.replace('Old', 'Latest'))
  const newest = commit(repo)
  assert.deepEqual(reapply(project, run, newest), {
    'index.html': original.replace('Title', 'New title').replace('Old', 'Latest'),
  })
  const next = store.start(project.id, run.goal, run.criteria, run.id, undefined, { refresh: true })
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(next.base, newest)
  assert.equal(
    blob(repo, next.candidate!, 'index.html').toString(),
    original.replace('Title', 'New title').replace('Old', 'Latest'),
  )
  assert.equal(git(repo, 'rev-parse', 'HEAD'), newest)
  writeFileSync(file, original.replace('Title', 'Custom').replace('Old', 'Latest'))
  const conflict = commit(repo)
  store.decide(next.id, 'refresh', '')
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(store.state.runs[0].status, 'failed')
  assert.match(store.state.runs[0].error!, /combine changes in index.html/)
  assert.equal(store.run(next.id).status, 'review')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), conflict)
  assert.match(readFileSync(file, 'utf8'), /Custom/)
  assert.equal(git(repo, 'status', '--porcelain'), '')
})
