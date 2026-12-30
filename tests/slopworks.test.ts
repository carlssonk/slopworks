import { fullWorkflow } from './layers.ts'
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
import { git, blob, propose, inspect } from '../server/git.ts'
import type { Builder } from '../server/builder.ts'
import { revisionHistory } from '../src/revisions.ts'

const stub: Builder = async (p, _run, start) => ({
  'site/style.css': blob(p.path, start, 'site/style.css').toString() + '\nh1{color:gold}',
})
async function fixture(t: TestContext, builder: Builder = stub) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-test-'))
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
test('pending Frame candidates keep their original approval guard after the rename', async (t) => {
  const { dir, run, project, store } = await fixture(t)
  assert.equal(git(project.path, 'rev-parse', 'refs/slopworks/' + run.id), run.candidate)
  git(project.path, 'update-ref', 'refs/frame/' + run.id, run.candidate!)
  git(project.path, 'update-ref', '-d', 'refs/slopworks/' + run.id)
  delete run.refNamespace
  store.save()
  const restored = new Store(dir, stub)
  restored.decide(run.id, 'approve', '')
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.candidate)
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
  assert.throws(() => propose(project, run, run.base, { '.git/config': 'name: X' }), /Invalid edit/)
  const next = fullWorkflow(
    store.start(project.id, run.goal, 'phrase that is not present', run.id, 'Adjust color'),
  )
  await store.execute(next)
  assert.match(next.error!, /missing required text/)
  assert.equal(run.status, 'review')
  const second = { ...run, id: 'second', parent: run.id, revision: 2 }
  const third = { ...run, id: 'third', parent: second.id, revision: 3 }
  const first = { ...run, status: 'revised' as const }
  const middle = { ...second, status: 'revised' as const }
  const mixed = [third, next, { ...third, id: 'other', parent: undefined }, middle, first]
  for (const anchor of [first, middle, third]) {
    assert.deepEqual(
      revisionHistory(anchor, mixed).map((r) => r.id),
      ['third', 'second', run.id],
    )
  }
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
  const queued = store.start(project.id, 'Two', '')
  assert.equal(queued.status, 'queued')
  store.decide(queued.id, 'cancel', '')
  store.decide(next.id, 'cancel', '')
  await executing
  assert.equal(next.status, 'cancelled')
  assert.equal(store.active.size, 0)
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.base)
})
test('a second static repository uses its own rules and reports identical screenshots', async (t) => {
  const { store, dir } = await fixture(t, async () => ({
    'index.html': '<h1>Another page</h1><!-- invisible -->',
  }))
  const path = join(dir, 'portfolio')
  mkdirSync(path)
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
  assert.deepEqual(p.editable, ['index.html'])
  assert.deepEqual(p.visible, [])
  const r = store.start(p.id, 'Demonstrate a visible change', '')
  await store.execute(r)
  assert.equal(r.status, 'review', r.error)
  assert.ok(r.verification?.observations.some((row) => row.after?.value === 'Identical'))
})

test('region feedback is restricted to the verified candidate and device bounds', async (t) => {
  const { store, run } = await fixture(t)
  const app = api(store, 4317)
  const region = { device: 'mobile', x: 30, y: 25, width: 200, height: 120 }
  const submit = (value: object, action = 'redirect') =>
    app.request('/api/runs/' + run.id, {
      method: 'POST',
      headers: {
        host: 'localhost:4317',
        origin: 'http://localhost:4317',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action, reason: 'Fix this', region: value }),
    })
  for (const bad of [
    { x: -1 },
    { width: 0 },
    { y: 800 },
    { x: 191 },
    { height: 1.5 },
    { device: 'other' },
    { file: 'another.png' },
  ]) {
    assert.equal((await submit({ ...region, ...bad })).status, 400)
  }
  assert.equal((await submit(region, 'approve')).status, 400)
  assert.equal(store.active.size, 0)
  assert.equal(store.state.runs.length, 1)
  assert.equal(run.status, 'review')
  let image: string | undefined
  store.builder = async (...args) => {
    image = args[4]
    throw new Error('test failure')
  }
  const next = store.start(run.project, run.goal, run.criteria, run.id, 'Text only')
  await store.execute(next)
  assert.equal(image, undefined)
  assert.equal(run.status, 'review')
})

test('browser can compare, redirect, approve and start another objective', async (t) => {
  let attachment: string | undefined
  const { dir, store, run, project } = await fixture(t, async (...args) => {
    attachment = args[4]
    return stub(...args)
  })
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
  assert.match(await page.title(), /Slopworks/)
  const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
  const theme = page.getByRole('switch', { name: 'Dark mode' })
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  const layout = () =>
    page.locator('.viewer').evaluate((viewer) => {
      const preview = viewer.querySelector('.stage')!.getBoundingClientRect()
      const actions = viewer.querySelector('.actions')!.getBoundingClientRect()
      if (actions.left >= preview.right && actions.top < preview.bottom) return 'beside'
      const image = viewer.querySelector('.viewport')!.getBoundingClientRect()
      if (
        actions.left >= image.right &&
        actions.right <= preview.right &&
        actions.bottom <= preview.bottom
      )
        return 'inside'
      return 'overlap'
    })
  const assertFits = async () => {
    const overflow = await page
      .getByRole('article')
      .first()
      .evaluate((card) => {
        const area = card.getBoundingClientRect()
        const header = document.querySelector('.feed-heading')!.getBoundingClientRect()
        const nav = document.querySelector('nav')!.getBoundingClientRect()
        const bottom =
          getComputedStyle(document.querySelector('nav')!).position === 'fixed'
            ? nav.top
            : innerHeight
        if (area.top < header.bottom - 1 || area.bottom > bottom + 1) return 'card'
        for (const element of card.querySelectorAll(
          '.post button, .post select, .viewport, .proof, .meta, .caption, .evidence',
        )) {
          const rect = element.getBoundingClientRect()
          if (!rect.height) continue
          if (
            rect.top < area.top - 1 ||
            rect.bottom > area.bottom + 1 ||
            rect.right > innerWidth ||
            rect.left < 0
          )
            return element.outerHTML.slice(0, 100)
          if (
            element.matches('button:enabled, select:enabled') &&
            !element.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            )
          )
            return 'Covered ' + element.outerHTML.slice(0, 100)
        }
        return null
      })
    assert.equal(overflow, null, JSON.stringify(page.viewportSize()))
  }
  await assertFits()
  assert.equal(await layout(), 'beside')
  assert.equal(await theme.count(), 0)
  assert.equal(await scheme(), 'dark')
  await click('Settings')
  assert.equal(await page.getByRole('dialog').getByRole('combobox').count(), 0)
  assert.equal(await theme.getAttribute('aria-checked'), 'true')
  await theme.click()
  await page.reload()
  assert.equal(await layout(), 'beside')
  await assertFits()
  assert.equal(await scheme(), 'light')
  await click('Settings')
  assert.equal(await theme.getAttribute('aria-checked'), 'false')
  await theme.click()
  await click('Close')
  assert.equal(await scheme(), 'dark')
  assert.equal(await layout(), 'beside')
  await click('Compare')
  await page.getByRole('slider').fill('64')
  assert.equal(await page.locator('.wire').evaluate((e) => (e as HTMLElement).style.left), '64%')
  await click('Mobile')
  await click('Expand comparison')
  await page.keyboard.press('Escape')
  await click('After')
  await click('Redirect')
  const mark = page.getByRole('button', { name: 'Mark a region on the screenshot' })
  await mark.click()
  await mark.press('Shift+ArrowRight')
  assert.match(await page.locator('.region-editor p').innerText(), /104 × 72/)
  await click('Clear selection')
  assert.equal(await page.locator('.region-box').count(), 0)
  const image = await mark.boundingBox()
  assert.ok(image)
  await page.mouse.move(image.x + image.width * 0.75, image.y + image.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(image.x + image.width * 0.25, image.y + image.height * 0.4)
  await page.mouse.up()
  const request = 'Make the heading golden' + ' and preserve the rest of the design'.repeat(30)
  await page.getByRole('textbox').fill(request)
  await click('Start revision')
  await page.getByText(request, { exact: true }).waitFor()
  assert.equal(run.status, 'revised')
  const revision = store.state.runs[0]
  assert.equal(revision.revision, 2)
  assert.equal(attachment, join(dir, run.id, 'mobile-after.png'))
  assert.equal(revision.region?.device, 'mobile')
  const box = revision.region!
  assert.ok(
    Math.abs(box.x - 98) < 3 &&
      Math.abs(box.y - 338) < 3 &&
      Math.abs(box.width - 195) < 3 &&
      Math.abs(box.height - 169) < 3,
  )
  assert.deepEqual(new Store(dir, stub).run(revision.id).region, box)
  const picker = page.getByRole('combobox', { name: 'Revision' })
  assert.equal(await picker.inputValue(), revision.id)
  await click('View diff')
  assert.match(await page.locator('pre').innerText(), /color:gold/)
  await click('Mobile')
  await click('Compare')
  await page.getByRole('slider').fill('57')
  assert.equal(await page.locator('pre').count(), 0)
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [812, 375],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await assertFits()
  }
  assert.equal(await layout(), 'inside')
  await click('View full description')
  assert.ok((await page.getByRole('dialog').innerText()).includes(request))
  assert.equal(
    await page.locator('dialog .region-image img').getAttribute('src'),
    '/api/media/' + run.id + '/mobile-after.png',
  )
  assert.equal(await page.locator('dialog .region-box').count(), 1)
  await click('Close')
  await click('Settings')
  assert.equal(await theme.isVisible(), true)
  await page.keyboard.press('Escape')
  const top = () =>
    page.locator('.stage').evaluate((el) => el.getBoundingClientRect().top + scrollY)
  const position = await top()
  await click('View diff')
  await assertFits()
  await click('Previous revision')
  assert.equal(await top(), position)
  assert.equal(await picker.inputValue(), run.id)
  assert.equal(
    await page.locator('.viewport img').last().getAttribute('src'),
    '/api/media/' + run.id + '/mobile-after.png',
  )
  assert.doesNotMatch(await page.locator('pre').innerText(), /color:gold/)
  await assertFits()
  await click('Close panel')
  assert.equal(await page.getByRole('slider').inputValue(), '57')
  assert.equal(await page.getByRole('button', { name: /Approve|Reject|Redirect/ }).count(), 0)
  assert.equal(await page.getByText('Make the heading golden').count(), 0)
  assert.throws(() => store.decide(run.id, 'approve', ''))
  await page.getByRole('button', { name: /Review evidence/ }).click()
  await assertFits()
  assert.ok((await page.locator('.details').innerText()).includes(run.candidate!.slice(0, 8)))
  await click('Expand comparison')
  await page.getByRole('dialog').getByLabel('Revision', { exact: true }).selectOption(revision.id)
  await page.keyboard.press('Escape')
  assert.ok((await page.locator('.details').innerText()).includes(revision.candidate!.slice(0, 8)))
  await picker.selectOption(run.id)
  await click('Back to latest · v2')
  await page.setViewportSize({ width: 1280, height: 800 })
  await click('Approve')
  await click('Merge locally')
  await page.getByText('All caught up').waitFor()
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), revision.candidate)
  await click('Activity')
  await page.getByRole('button', { name: 'View change' }).last().click()
  assert.equal(await picker.inputValue(), run.id)
  await click('Next revision')
  assert.equal(await picker.inputValue(), revision.id)
  await page.getByText('Approved', { exact: true }).waitFor()
  await click('Agents')
  assert.equal(await page.getByRole('spinbutton').count(), 0)
  const originalTimeout = store.state.timeout
  await click('Save settings')
  await page.getByText('Settings saved').waitFor()
  assert.equal(store.state.timeout, originalTimeout)
  await page.setViewportSize({ width: 375, height: 720 })
  await page.getByRole('button', { name: /Review feed/ }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  store.builder = async () => ({
    'site/style.css': 'h1 {color:red} nav {display:flex;flex-wrap:wrap}',
  })
  await click('New task')
  await page.getByLabel('What would you like to accomplish?').fill('Make the title red')
  await click('Start task')
  await page.getByRole('heading', { name: 'Make the title red' }).waitFor()
  await click('Reject')
  await page.getByRole('textbox').fill('Keep the original color')
  await click('Reject change')
  await page.getByText('All caught up').waitFor()
  assert.equal(store.state.runs[0].status, 'rejected')
  await page.reload()
  await click('Reviewed')
  assert.equal(await page.getByRole('article').count(), 2)
  assert.equal(await page.locator('.mobile').count(), 2)
  assert.equal(await page.getByRole('button', { name: 'Approve' }).count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  const first = page.getByRole('article').first()
  await assertFits()
  const decision = first.locator('.decision')
  await decision.evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
  const bounds = await decision.boundingBox()
  const nav = await page.getByRole('navigation').boundingBox()
  assert.ok(bounds && nav && bounds.y > 0 && bounds.y + bounds.height <= nav.y)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await first.getByRole('button', { name: 'Compare' }).click()
  const slider = first.getByRole('slider')
  await slider.press('ArrowDown')
  assert.equal(await slider.inputValue(), '39')
  await first.getByRole('button', { name: 'Expand comparison' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  const next = page.getByRole('button', { name: 'Next post' })
  assert.equal(await next.isEnabled(), true)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="Next post"]')?.matches(':disabled'),
  )
  assert.ok(
    await page
      .getByRole('article')
      .last()
      .evaluate((el) => el.getBoundingClientRect().top < 120),
  )
  await click('Previous post')
  await page.waitForFunction(() => window.scrollY === 0)
  await click('For review')
  await page.getByText('All caught up').waitFor()
  assert.deepEqual(errors, [])
})

test('changing editable files requires owner confirmation and a current scan', async (t) => {
  const { store, run, project } = await fixture(t)
  const { profile, base } = inspect(project.path)
  profile.editable = ['site/index.html']
  store.configure(project.id, profile, base)
  assert.throws(() => store.decide(run.id, 'approve', ''), /unauthorized/)
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), base)
  profile.editable = ['site/style.css']
  store.decide(run.id, 'reject', 'Change scope')
  assert.deepEqual(store.configure(project.id, profile, base).editable, ['site/style.css'])
  writeFileSync(join(project.path, 'site/extra.css'), 'body{color:red}')
  git(project.path, 'add', '.')
  git(
    project.path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Add styles',
  )
  assert.throws(() => store.configure(project.id, profile, base), /branch changed/)
  assert.deepEqual(store.project(project.id).editable, ['site/style.css'])
  const next = store.start(project.id, 'Restyle', '')
  assert.throws(
    () =>
      propose(store.project(project.id), next, next.base, { 'site/extra.css': 'body{color:blue}' }),
    /Invalid edit/,
  )
})
