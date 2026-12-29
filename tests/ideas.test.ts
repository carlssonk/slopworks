import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { fixture, fix } from './autonomy-fixture.ts'
import { renderer } from './weather-fixture.ts'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'
import { api } from '../server/api.ts'
import { changeIdeas } from '../server/backlog.ts'
import { inbox } from '../src/ideaGroups.ts'
async function setup(t: TestContext) {
  const f = fixture()
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  for (let i = 0; i < 2; i++) {
    f.create({ calls: 1 })
    await f.store.autonomy.tick()
  }
  const groups = inbox(f.store.state, f.p.id)
  assert.equal(groups.length, 2)
  const group = groups[0]
  assert.equal(group.entries.length, 2)
  const key = { id: group.first.idea.id, version: 0 }
  return { ...f, group, key }
}
test('Grouped inbox actions preserve original reports, survive restarts and cannot cross projects', async (t) => {
  const { store, p, key, group, root, builder, another } = await setup(t)
  const other = another()
  const change = { ...key, action: 'prioritize' }
  assert.throws(() => changeIdeas(store.state, other.id, change), /changed/)
  changeIdeas(store.state, p.id, change)
  assert.throws(() => changeIdeas(store.state, p.id, change), /changed/)
  changeIdeas(store.state, p.id, {
    ...key,
    version: 1,
    action: 'refine',
    goal: 'Better weather',
    test: 'Rain persists',
    interactive: true,
  })
  changeIdeas(store.state, p.id, { ...key, version: 2, action: 'defer' })
  store.save()
  const reopened = new Store(root, builder)
  const [found] = inbox(reopened.state, p.id)
  assert.ok(
    found.entries.every(
      (e) => e.idea.deferred && e.idea.priority && e.idea.draft?.goal === 'Better weather',
    ),
  )
  assert.equal(found.first.idea.goal, fix.goal)
  changeIdeas(reopened.state, p.id, { ...key, version: 3, action: 'reopen' })
  reopened.autonomy.control({ action: 'dismiss', id: group.entries[1].idea.id })
  assert.ok(found.entries.every((e) => e.idea.dismissed))
})
test('Promotion checks both current authority and matching evidence before any provider call', async (t) => {
  const { store, p, key, prompts, repo } = await setup(t)
  const counts = prompts.length
  const promote = () =>
    store.start(p.id, '', '', undefined, undefined, {
      promotion: changeIdeas(store.state, p.id, {
        ...key,
        action: 'promote',
        projectVersion: p.version ?? p.id,
        connection: store.agent,
      })!,
    })
  const allowed = p.editable
  p.editable = ['index.html']
  assert.throws(promote, /permissions/)
  p.editable = allowed
  writeFileSync(join(repo, 'weather.js'), renderer)
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Fix independently',
  )
  assert.throws(promote, /Stale evidence/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(prompts.length, counts)
  assert.ok(!inbox(store.state, p.id)[0].first.idea.run)
})
test('Mobile owner promotes a refined idea after a non-overlapping change and follows the review link', async (t) => {
  const { store, p, repo, another, create, settings } = await setup(t)
  const other = another()
  other.name = 'Second coast'
  create({ calls: 1, projects: settings().projects.filter((item) => item.id === other.id) })
  await store.autonomy.tick()
  writeFileSync(join(repo, 'notes.md'), 'unrelated')
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Unrelated change',
  )
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const b = await chromium.launch()
  t.after(async () => {
    server.close()
    await b.close()
  })
  const page = await b.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(7500)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await page.goto('http://127.0.0.1:' + port)
  await click('Activity')
  await click('Ideas')
  const cards = page.locator('.autonomy .project')
  assert.equal(await cards.count(), 4)
  const otherCards = cards.filter({ hasText: 'Second coast' })
  assert.equal(await otherCards.count(), 2)
  await otherCards.first().getByRole('button', { name: 'Prioritize' }).click()
  await page.getByText('Second coast · Priority · 1 report').waitFor()
  assert.ok(inbox(store.state, other.id)[0].first.idea.priority)
  assert.ok(!inbox(store.state, p.id)[0].first.idea.priority)
  await click('Switch project · All projects')
  await click(p.name)
  assert.equal(await cards.count(), 2)
  await click('Prioritize')
  await page.getByText('Priority · 2 reports').waitFor()
  await click('Refine')
  await page.getByLabel('Task prompt', { exact: true }).fill('Let the rain control change the sky')
  await page.getByLabel('Acceptance check').fill('Reloading keeps the rain visible')
  await click('Save refinement')
  await page.getByText('Let the rain control change the sky', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByText('Turn into a task').first().click()
  await click('Start change')
  await page
    .getByRole('button', { name: 'Approve', exact: true })
    .first()
    .waitFor({ timeout: 90000 })
  const [run] = store.state.runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.goal, 'Let the rain control change the sky')
  assert.equal(run.feature!.requirements[0].label, 'Reloading keeps the rain visible')
  assert.notEqual(run.base, run.idea?.base)
  assert.ok(inbox(store.state, p.id).find((g) => g.entries.every((e) => e.idea.run === run.id)))
  await click('Activity')
  await click('Ideas')
  await page.getByLabel('Show', { exact: true }).selectOption('Started')
  await click('View change')
  await page.getByRole('button', { name: 'Approve', exact: true }).first().waitFor()
})
