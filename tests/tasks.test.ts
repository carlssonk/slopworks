import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { fixture, fix } from './autonomy-fixture.ts'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'
import { harness } from './cloud-harness.ts'
import { read } from '../cloud/database.ts'
import type { Builder } from '../server/builder.ts'

test('New task shares the prompt across approaches and runs scheduled Direct tasks without discovery', async (t) => {
  let now = Date.now()
  const { store, repo, builder, root, p, prompts } = fixture({ now: () => now })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const before = git(repo, 'rev-parse', 'HEAD')
  const ask = builder.ask!
  builder.ask = async (...args) => {
    if (args[0].includes('Before implementation'))
      return JSON.stringify([{ label: fix.test, interactive: true }])
    return ask(...args)
  }
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(7500)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const mode = (name: string) => page.getByRole('radio', { name, exact: true })
  const view = async (name: string) => {
    assert.ok(
      await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('dialog, .dialogbody')].every(
          (e) => e.scrollWidth <= e.clientWidth + 1,
        ),
      ),
    )
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '.slopworks-local/tasks/' + name + '.png' })
  }
  await page.goto('http://127.0.0.1:' + port)
  await button('New task').click()
  assert.ok(await mode('Direct').isChecked())
  const field = page.getByLabel('What would you like to accomplish?')
  const composer = page.getByLabel('Planning message')
  const quickGoal = 'Keep the weather selection.\nPreserve the layout.'
  await composer.fill(quickGoal)
  assert.equal(await page.locator('.task-copy').textContent(), quickGoal)
  // Capture a direct submission without occupying a slot for the scheduling test.
  await page.route('**/api/runs', (route) => route.fulfill({ json: { id: crypto.randomUUID() } }), {
    times: 1,
  })
  const [submitted] = await Promise.all([
    page.waitForRequest('**/api/runs'),
    button('Start task').click(),
  ])
  assert.equal(submitted.postDataJSON().goal, quickGoal)
  assert.equal(prompts.length, 0)
  await composer.waitFor({ state: 'hidden' })
  await button('New task').click()
  assert.equal(await composer.inputValue(), '')
  await composer.fill(fix.goal)
  assert.equal(await page.locator('.task-copy').innerText(), fix.goal)
  assert.ok(await button('Start task').isEnabled())
  await page.setViewportSize({ width: 1920, height: 1080 })
  assert.ok((await page.locator('.task-page').boundingBox())!.width > 1600)
  for (const height of [1080, 480]) {
    await page.setViewportSize({ width: 1920, height })
    const panel = (await page.locator('.task-settings').boundingBox())!
    assert.equal(panel.y, 0)
    assert.equal(panel.height, height)
    const start = (await button('Start task').boundingBox())!
    assert.equal(start.y + start.height, height - 24)
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), height)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await view('objective')
  await page.getByText('Add evidence', { exact: true }).click()
  await page
    .getByLabel('Reproduction steps, report or log excerpt')
    .fill('Reopen the page after enabling Rain.')
  await page.getByRole('radiogroup', { name: 'Approach' }).waitFor()
  await mode('Explore').check()
  assert.equal(await field.inputValue(), fix.goal)
  await field.fill('x'.repeat(401))
  await page.getByText(/Shorten the prompt by 1 character/).waitFor()
  assert.ok(await button('Start task').isDisabled())
  await mode('Direct').check()
  assert.equal(await composer.inputValue(), 'x'.repeat(401))
  assert.ok(await button('Start task').isEnabled())
  await mode('Explore').check()
  const updated = fix.goal + ' Preserve the layout.'
  await field.fill(updated)
  await page.getByLabel('When', { exact: true }).selectOption('once')
  await page.locator('[name=at]').fill('2099-01-15T10:00')
  await view('standing')
  await page.setViewportSize({ width: 320, height: 710 })
  await mode('Autopilot').check()
  assert.ok(await field.isHidden())
  await view('wildcard')
  await page.keyboard.press('ArrowLeft')
  assert.ok(await mode('Explore').isChecked())
  await page.keyboard.press('ArrowLeft')
  assert.ok(await mode('Direct').isChecked())
  assert.equal(await page.locator('.task-copy').innerText(), updated)
  await button('Schedule task').click()
  await page.getByText(/Next window/).waitFor()
  await view('scheduled')
  assert.equal(await button('Scheduled').getAttribute('aria-pressed'), 'true')
  await button('Runs').click()
  await button('Scheduled').click()
  await button('Use again').click()
  assert.ok(await mode('Direct').isChecked())
  assert.equal(await page.locator('.task-copy').innerText(), updated)
  await page.keyboard.press('Escape')
  const [plan] = store.autonomy.data.plans
  assert.equal(plan.mode, 'objective')
  assert.equal(plan.projects[0].id, p.id)
  assert.equal(plan.evidence, 'Reopen the page after enabling Rain.')
  await store.autonomy.tick()
  assert.equal(store.state.runs.length, 0)
  now = plan.next!
  await store.autonomy.tick()
  await store.autonomy.tick()
  assert.equal(store.state.runs.length, 1, store.autonomy.data.sessions[0].reason)
  const [run] = store.state.runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.goal, updated)
  assert.equal(run.evidence, plan.evidence)
  assert.equal(run.autonomy, store.autonomy.data.sessions[0].id)
  assert.equal(store.autonomy.data.sessions[0].findings[0].ideas.length, 0)
  assert.doesNotMatch(prompts.join(' '), /Discover/)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before)
  await button('View change').click()
  await button('Approve').waitFor()
})

test('scheduled objectives reject unrelated repositories, duplicate delivery and changed permissions', async (t) => {
  const { store, p, root, prompts } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const settings = {
    id: crypto.randomUUID(),
    mode: 'objective',
    connection: 'External agent',
    goal: fix.goal,
    projects: [{ id: p.id, version: p.version ?? p.id }],
    when: 'available',
    zone: 'UTC',
    at: '',
  }
  const create = (extra: object = {}) =>
    store.autonomy.control({ action: 'create', settings: { ...settings, ...extra } })
  assert.throws(() => create({ repositories: ['invalid'] }), /writable repository/)
  assert.throws(() => create({ screenshot: crypto.randomUUID() }))
  assert.throws(() => create({ goal: ' ' }))
  create()
  create()
  assert.equal(store.autonomy.data.plans.length, 1)
  p.version = crypto.randomUUID()
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /permissions changed/)
  assert.equal(prompts.length, 0)
  assert.equal(store.state.runs.length, 0)
})

test('hosted daily objectives start directly at the requested goal and wait for approval', async (t) => {
  const h = await harness()
  t.after(h.close)
  const p = await h.api('projects', { path: 'test/trails' })
  const before = h.head()
  const goal = 'Give the hike list a light green background.'
  await h.api('autonomy', {
    action: 'create',
    settings: {
      id: crypto.randomUUID(),
      mode: 'objective',
      goal,
      connection: 'Cloud agent',
      projects: [{ id: p.id, version: p.version ?? p.id }],
      when: 'daily',
      at: '2099-01-01T10:00',
      zone: 'UTC',
    },
  })
  assert.equal(h.jobs.length, 0)
  const { state, save } = await read(h.db)
  state.autonomy!.plans[0].next = Date.now() - 100
  await save()
  await h.wake()
  assert.equal(h.jobs.length, 1)
  const prompts: string[] = []
  const builder: Builder = async (p, r, base) => {
    assert.equal(r.goal, goal)
    return {
      'index.html':
        git(p.path, 'show', base + ':index.html') + '<style>ul{background:#cfc}</style>',
    }
  }
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify(
      prompt.includes('Before implementation')
        ? [{ label: 'Hike list is light green', interactive: false }]
        : [{ test: 1, visible: 'ul' }],
    )
  }
  await h.work(h.jobs[0], builder)
  const result = await h.state()
  const [run] = result.runs
  assert.equal(run?.status, 'review', run?.error ?? result.autonomy!.sessions[0].reason)
  assert.equal(run.goal, goal)
  assert.doesNotMatch(prompts.join(' '), /Discover/)
  assert.ok(result.autonomy!.plans[0].next! > Date.now())
  assert.equal(h.head(), before)
})
