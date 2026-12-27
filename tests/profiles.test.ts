import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { instructions } from '../server/builder.ts'
import { git, inspect } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { harness } from './cloud-harness.ts'
import { post } from '../runner/client.ts'
import { discover, configure, parseSuggestion } from '../server/profile.ts'

test('local discovery reads committed guidance and keeps edit scope outside the repository', (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-profile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'local')
  mkdirSync(repo)
  const contents = {
    'AGENTS.md': 'Use semantic markup',
    'README.md': 'Keep captions short',
    'CLAUDE.md': 'No external fonts',
    'index.html': '<main><h1>Test</h1></main>',
    'style.css': 'body{color:black}',
    'credentials.json': 'never include',
    '.env': 'never send',
  }
  for (const [name, text] of Object.entries(contents)) writeFileSync(join(repo, name), text)
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const { base, profile, files } = inspect(repo)
  assert.deepEqual(files, ['index.html', 'style.css'])
  const store = new Store(join(dir, 'prefs'))
  profile.instructions = 'Use a restrained palette'
  profile.guidance = ['AGENTS.md', 'README.md']
  profile.editable = ['style.css']
  const p = store.add(repo, profile, base)
  assert.throws(() => store.configure(p.id, { ...profile, editable: ['.env'] }, base))
  assert.throws(() => store.configure(p.id, { ...profile, editable: ['AGENTS.md'] }, base))
  const restored = new Store(store.dir)
  assert.equal(restored.project(p.id).instructions, profile.instructions)
  const r = restored.start(p.id, 'Adjust the colors', '')
  assert.throws(() => restored.configure(p.id, profile, base), /pending review/)
  const prompt = instructions(restored.project(p.id), r, base, new AbortController().signal)
  assert.match(prompt, /Use a restrained palette/)
  assert.match(prompt, /Use semantic markup/)
  assert.match(prompt, /Keep captions short/)
  assert.doesNotMatch(prompt, /No external fonts|never include|never send|<h1>Test/)
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('discover package entry, bound file scope and reject suggestions that change permissions', () => {
  const pkg = JSON.stringify({ name: 'report', bin: { report: './bin/report.mjs' } })
  const entries = [
    'package.json',
    'bin/report.mjs',
    'other.mjs',
    'node_modules/lib.js',
    'server.key',
    '../bad.js',
    ...Array.from({ length: 24 }, (_, i) => 'bin/file' + i + '.mjs'),
  ].map((path) => ({ path, size: 100 }))
  const scan = discover('test/tools', 'a'.repeat(40), entries, { 'package.json': pkg })
  assert.equal(scan.profile.entry, 'bin/report.mjs')
  assert.equal(scan.profile.editable.length, 12)
  assert.ok(scan.profile.editable.every((f) => f.startsWith('bin/')))
  assert.equal(scan.profile.runner?.kind, 'cli')
  assert.throws(() => configure(scan, '1', { ...scan.profile, editable: ['node_modules/lib.js'] }))
  assert.throws(
    () =>
      parseSuggestion({ 'checks.json': JSON.stringify({ visible: [], editable: ['other.mjs'] }) }),
    /invalid/,
  )
})

test('GitHub onboarding and settings use pinned discovery and owner-approved suggestions', async (t) => {
  const h = await harness()
  t.after(h.close)
  const path = 'test/trails'
  const scan = await h.api('projects/inspect', { path })
  assert.equal(scan.base, h.head())
  assert.equal(scan.profile.name, 'Trail log')
  assert.deepEqual(scan.files, ['index.html'])
  assert.match(scan.profile.runner.steps[1].click, /form button/)
  assert.ok(!('excerpts' in scan))
  assert.equal((await h.state()).projects.length, 0)
  const profile = { ...scan.profile, instructions: 'Test both color modes' }
  const body = { path, profile, base: scan.base }
  await assert.rejects(h.api('projects', { ...body, base: '0'.repeat(40) }), /branch changed/)
  await assert.rejects(
    h.api('projects', { ...body, profile: { ...profile, editable: ['other.html'] } }),
    /unsupported source/,
  )
  const { code } = await h.api('runners/pair', {})
  const info = { name: 'Mac', slots: 1, agents: ['Codex'] }
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const connection = { url: h.url, secret }
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
  const { id } = await h.api('projects/suggest', body)
  assert.deepEqual((await (await post(connection, 'poll', info)).json()).waiting, [id])
  const { packet } = await (await post(connection, 'claim', { id })).json()
  assert.match(packet.prompt, /Test both color modes/)
  assert.deepEqual(packet.editable, ['checks.json'])
  await assert.rejects(
    post(connection, 'complete', { id, edits: { 'index.html': 'unwanted' } }),
    /400/,
  )
  const checks = { visible: ['form', 'h1'], runner: profile.runner }
  await post(connection, 'complete', { id, edits: { 'checks.json': JSON.stringify(checks) } })
  assert.equal((await h.state()).projects.length, 0)
  assert.deepEqual((await h.api('projects/suggest/' + id)).checks, checks)
  const p = await h.api('projects', { ...body, profile: { ...profile, ...checks } })
  const change = {
    profile: { ...profile, instructions: 'Prefer native controls' },
    base: scan.base,
  }
  await h.api('projects/' + p.id + '/settings', change)
  assert.equal((await h.state()).projects[0].instructions, 'Prefer native controls')
  await h.api('runs', { project: p.id, goal: 'Change style', criteria: '' })
  await assert.rejects(h.api('projects/' + p.id + '/settings', change), /pending review/)
  assert.equal(h.head(), scan.base)
})

test('reviewing a detected profile in the browser works on mobile and desktop', async (t) => {
  const h = await harness(false, true)
  t.after(h.close)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(7500)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await click('Projects')
  await click('Connect project')
  const dialog = page.getByRole('dialog')
  const picker = dialog.getByRole('combobox', { name: 'GitHub repository' })
  await dialog.getByRole('option', { name: 'test/trails' }).waitFor()
  await picker.fill('Missing')
  await dialog.getByText('No matching repositories.').waitFor()
  assert.ok(await dialog.getByRole('button', { name: 'Inspect project' }).isDisabled())
  h.test.repositories.push('test/fourth')
  await click('Refresh')
  await dialog.getByRole('option', { name: 'test/fourth' }).waitFor()
  await dialog.getByRole('link', { name: 'Manage GitHub App access' }).waitFor()
  await dialog.getByRole('option', { name: 'test/trails' }).waitFor()
  await picker.fill('TRAI')
  await picker.press('ArrowDown')
  await picker.press('Enter')
  assert.equal(await picker.inputValue(), 'test/trails')
  await click('Inspect project')
  await dialog.getByLabel('Custom instructions').fill('Always test a new entry')
  await dialog.locator('summary').filter({ hasText: 'Verification checks' }).click()
  assert.match(await dialog.getByLabel('Step 2', { exact: true }).inputValue(), /form button/)
  for (const width of [390, 1250]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '/tmp/slop-profile-' + width + '.png' })
  }
  await dialog.getByRole('button', { name: 'Connect project' }).click()
  await click('Edit settings')
  assert.equal(
    await dialog.getByLabel('Custom instructions').inputValue(),
    'Always test a new entry',
  )
  await dialog.locator('summary').filter({ hasText: 'Files and permissions' }).click()
  const repository = dialog.getByRole('checkbox', { name: 'Full repository access' })
  assert.equal(await repository.isChecked(), false)
  await repository.check()
  assert.equal(await dialog.getByText('Only selected files', { exact: false }).count(), 0)
  await dialog.getByLabel('Custom instructions').fill('Use natural colors')
  await click('Save project')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('Use natural colors').waitFor()
  const [updated] = (await h.state()).projects
  assert.equal(updated.repository, true)
  assert.deepEqual(updated.editable, [])
  await page.reload()
  await click('Projects')
  await page.getByText('Use natural colors').waitFor()
  await click('Connect project')
  const existing = dialog.getByRole('option', { name: /test\/trails/ })
  await existing.waitFor()
  assert.equal(await existing.getAttribute('aria-disabled'), 'true')
  for (const width of [390, 1250]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '/tmp/slop-picker-' + width + '.png' })
  }
  await click('Close')
  await click('Disconnect')
  await click('Disconnect project')
  await page.getByText('Project disconnected').waitFor()
  assert.equal((await h.state()).projects.length, 0)
  await click('Connect project')
  await existing.click()
  await click('Inspect project')
  await dialog.locator('summary').filter({ hasText: 'Files and permissions' }).click()
  assert.equal(await repository.isChecked(), true)
  await repository.uncheck()
  assert.equal(await dialog.getByRole('checkbox', { name: 'index.html' }).isChecked(), true)
  assert.equal(await dialog.getByLabel('Custom instructions').inputValue(), 'Use natural colors')
  await dialog.getByRole('button', { name: 'Connect project' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('Use natural colors').waitFor()
  assert.equal((await h.state()).projects.length, 1)
  assert.equal(git(h.repo, 'status', '--porcelain'), '')
  assert.ok(readFileSync(join(h.repo, 'index.html'), 'utf8').includes('Trail log'))
})

test('disconnect preserves history, blocks old project IDs and requires an idle project', async (t) => {
  const h = await harness()
  t.after(h.close)
  assert.equal((await fetch(h.url + '/api/projects/repositories')).status, 403)
  const run = await h.seed()
  const path = 'test/trails'
  const project = run.project
  const disconnect = () => h.api('projects/' + project + '/disconnect', {})
  const submit = () => h.api('runs', { project, goal: 'Change style', criteria: '' })
  await assert.rejects(disconnect(), /pending reviews/)
  await h.api('runs/' + run.id, { action: 'reject', reason: 'Change direction' })
  const next = await submit()
  await assert.rejects(disconnect(), /pending reviews/)
  await h.api('runs/' + next.id, { action: 'cancel' })
  await disconnect()
  const result = await h.state()
  assert.equal(result.projects.length, 0)
  assert.equal(result.disconnected?.[0].id, project)
  assert.equal(result.runs.find((r) => r.id === run.id)?.status, 'rejected')
  assert.equal((await h.request('media/' + run.id + '/desktop-after.png')).status, 200)
  await assert.rejects(submit(), /not connected/)
  await assert.rejects(disconnect(), /not connected/)
  const { profile, base } = await h.api('projects/inspect', { path })
  await assert.rejects(
    h.api('projects/' + project + '/settings', { profile, base }),
    /not connected/,
  )
  assert.equal((await h.api('projects', { path, profile, base })).id, project)
  assert.equal((await h.state()).disconnected?.length, 0)
  assert.equal(h.head(), base)
})

test('Cloudflare server settings default off and submit reproducible commands on mobile', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { id } = await h.api('projects', { path: 'test/trails' })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(7500)
  let body
  await page.route(h.url + '/**', async (route) => {
    const req = route.request()
    const headers = { ...req.headers(), 'cf-access-jwt-assertion': h.jwt }
    if (req.url().endsWith('/api/projects/' + id + '/settings')) {
      body = req.postDataJSON()
      return route.fulfill({ json: { ok: true } })
    }
    const response = await route.fetch({ headers })
    if (req.url().endsWith('/api/state') && response.status() === 200)
      return route.fulfill({ response, json: { ...(await response.json()), backend: 'Sandbox' } })
    await route.fulfill({ response })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await click('Projects')
  await click('Edit settings')
  const dialog = page.getByRole('dialog')
  await dialog.locator('summary').filter({ hasText: 'Verification checks' }).click()
  const box = dialog.getByRole('checkbox', { name: 'Build and serve in Cloudflare' })
  assert.equal(await box.isChecked(), false)
  await box.check()
  assert.equal(await dialog.getByLabel('Server port').inputValue(), '4173')
  await dialog.getByLabel('Build command').fill('npm run build')
  await dialog.getByLabel('Server command').fill('node serve.mjs')
  await dialog.getByLabel('Page path').fill('/hikes')
  await dialog.getByLabel('Server port').fill('8080')
  await click('Save project')
  await dialog.getByText('Choose a port', { exact: false }).waitFor()
  assert.equal(body, undefined)
  await dialog.getByLabel('Server port').fill('4321')
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await click('Save project')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(
    (body as unknown as { profile: { runner: { web: object } } }).profile.runner.web,
    { port: 4321, path: '/hikes', build: ['npm', 'run', 'build'], start: ['node', 'serve.mjs'] },
  )
  await assert.rejects(h.api('projects/' + id + '/settings', body), /Cloudflare verifier/)
})
