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
import { discover, configure } from '../server/profile.ts'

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
  restored.configure(p.id, { ...profile, instructions: 'New instructions' }, base)
  assert.equal(restored.project(p.id).instructions, 'New instructions')
  const prompt = instructions(r.buildProfile!, r, base, new AbortController().signal)
  assert.match(prompt, /Use a restrained palette/)
  assert.match(prompt, /Use semantic markup/)
  assert.match(prompt, /Keep captions short/)
  assert.doesNotMatch(prompt, /No external fonts|never include|never send|<h1>Test/)
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('a different entry detects its own checks without inspecting excluded files', (t) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'slopworks-entry-')))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  for (const [file, text] of Object.entries({
    'index.html': '<h1>Welcome</h1>',
    'other.html': '<nav>Menu</nav><script>void 0</script>',
    'cli.js': 'console.log("ready")',
    'private-key.js': 'do not read',
  }))
    writeFileSync(join(repo, file), text)
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const baseline = inspect(repo)
  assert.deepEqual(baseline.profile.visible, [])
  const alternate = inspect(repo, 'other.html')
  assert.equal(alternate.profile.entry, 'other.html')
  assert.deepEqual(alternate.profile.visible, [])
  assert.deepEqual(alternate.profile.runner, { kind: 'browser', steps: [] })
  const cli = inspect(repo, 'cli.js')
  assert.deepEqual(cli.profile.runner, {
    kind: 'cli',
    command: ['node', 'cli.js'],
    check: ['node', '--check', 'cli.js'],
  })
  assert.deepEqual(inspect(repo, 'private-key.js'), baseline)
  assert.deepEqual(inspect(repo, 'missing.html'), baseline)
})

test('detect package entry and bound the initial file scope', () => {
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
})

test('GitHub onboarding and settings use pinned discovery and owner-approved permissions', async (t) => {
  const h = await harness()
  t.after(h.close)
  const path = 'test/trails'
  const scan = await h.api('projects/inspect', { path })
  assert.equal(scan.base, h.head())
  assert.equal(scan.profile.name, 'Trail log')
  assert.deepEqual(scan.files, ['index.html'])
  assert.deepEqual(scan.profile.runner.steps, [])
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
  assert.ok(secret)
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
  const p = await h.api('projects', body)
  const change = {
    profile: { ...profile, instructions: 'Prefer native controls' },
    base: scan.base,
  }
  await h.api('projects/' + p.id + '/settings', change)
  assert.equal((await h.state()).projects[0].instructions, 'Prefer native controls')
  await h.api('runs', { project: p.id, goal: 'Change style', criteria: '' })
  await h.api('projects/' + p.id + '/extras', { extras: ['repair'] })
  await h.api('projects/' + p.id + '/settings', { ...change, taskLimit: 1 })
  // Extras are kept when settings change. Repair needs acceptance criteria.
  const kept = (await h.api('state')).projects.find((item: { id: string }) => item.id === p.id)
  assert.deepEqual(kept.extras, ['criteria', 'repair'])
  assert.equal((await h.state()).projects[0].taskLimit, 1)
  assert.equal(h.head(), scan.base)
})

test('reviewing a detected profile in the browser works on mobile and desktop', async (t) => {
  const h = await harness(false, true)
  t.after(h.close)
  writeFileSync(join(h.repo, 'about.html'), '<nav>About us</nav>')
  git(h.repo, 'add', 'about.html')
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Second page',
  )
  git(h.repo, 'push', h.remote, 'main')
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
  await dialog.getByText(/Desktop and mobile browser checks/).waitFor()
  await dialog.locator('summary').filter({ hasText: 'Goals and principles' }).click()
  await dialog.getByLabel('Project constraints').fill('Always test a new entry')
  assert.equal(await dialog.getByLabel('Step 2', { exact: true }).count(), 0)
  assert.equal(await dialog.getByLabel('Proof type').count(), 0)
  for (const width of [390, 1250]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '/tmp/slop-profile-' + width + '.png' })
  }
  await dialog.getByRole('button', { name: 'Connect project' }).click()
  await click('Edit settings')
  assert.equal(
    await dialog.getByLabel('Project constraints').inputValue(),
    'Always test a new entry',
  )
  await dialog.locator('summary').filter({ hasText: 'Files and permissions' }).click()
  const entry = dialog.getByRole('combobox', { name: 'Entry file' })
  await entry.selectOption('about.html')
  await dialog.getByText('Desktop and mobile screenshots').waitFor()
  assert.equal(await dialog.getByRole('checkbox', { name: 'about.html' }).isChecked(), false)
  assert.equal(await dialog.getByRole('checkbox', { name: 'index.html' }).isChecked(), true)
  assert.equal(
    await dialog.getByLabel('Project constraints').inputValue(),
    'Always test a new entry',
  )
  await entry.selectOption('index.html')
  await dialog.getByText('Desktop and mobile browser checks').waitFor()
  const repository = dialog.getByRole('checkbox', { name: 'Full repository access' })
  assert.equal(await repository.isChecked(), false)
  await click('Clear selection')
  await click('Allow read & write to all files')
  assert.ok(await dialog.getByRole('checkbox', { name: 'index.html' }).isChecked())
  assert.equal(await repository.isChecked(), false)
  await repository.check()
  assert.equal(await dialog.getByText('Only selected files', { exact: false }).count(), 0)
  await dialog.locator('summary').filter({ hasText: 'Goals and principles' }).click()
  await dialog.getByLabel('Project constraints').fill('Use natural colors')
  await click('Save project')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText('Use natural colors').waitFor()
  const [updated] = (await h.state()).projects
  assert.equal(updated.repository, true)
  assert.ok(
    updated.runner && updated.runner.kind === 'browser' && updated.runner.steps.length === 0,
  )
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
  await click('Edit settings')
  // Disconnect must stay available after the settings have loaded.
  await dialog.getByRole('button', { name: 'Save project' }).waitFor()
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
  assert.equal(await dialog.getByLabel('Project constraints').inputValue(), 'Use natural colors')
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
  await dialog.locator('summary').filter({ hasText: 'Runtime commands' }).click()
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
  await h.api('projects/' + id + '/settings', body)
  assert.deepEqual(
    (await h.state()).projects[0].runner,
    (body as unknown as { profile: { runner: object } }).profile.runner,
  )
})
