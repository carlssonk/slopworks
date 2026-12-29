import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { buildPacket, instructions, type Builder } from '../server/builder.ts'
import { git, inspect, propose } from '../server/git.ts'
import { projectContext, discoverContext } from '../server/project-map.ts'
import { Store } from '../server/store.ts'

const goal = 'Reject blank codes when I click Join'
function commit(path: string) {
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Update')
}
function setup(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-map-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'repo')
  mkdirSync(join(path, 'tests'), { recursive: true })
  const files = {
    'index.html': '<h1>Welcome</h1><script type="module" src="./start.js"></script>',
    'start.js':
      "import {renderPanel} from './renderer.js'\nexport function joinGame(codes) { return renderPanel(codes) }",
    'renderer.js':
      "import {color} from './palette.js'\nexport function renderPanel(value){ return color + value }",
    'palette.ts': '// padding\n'.repeat(2000) + 'export const nightBeam = "bright"',
    'tests/start.test.js': "import {joinGame} from '../start'\n// reject blank codes",
    'notes.ts': '// do-not-send',
    'secrets.ts': '// join join codes hidden-secret',
    'AGENTS.md': 'Keep controls accessible.',
  }
  for (const [name, body] of Object.entries(files)) writeFileSync(join(path, name), body)
  git(path, 'init', '-b', 'main')
  commit(path)
  const { base, profile } = inspect(path)
  const prompts: string[] = []
  const builder: Builder = async () => {
    throw Error('Unexpected build')
  }
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify({
      goal,
      assumption: 'Preserve valid codes.',
      questions: [],
    })
  }
  const store = new Store(root, builder)
  const settings = {
    ...profile,
    editable: ['start.js'],
    contextFiles: ['renderer.js', 'palette.ts', 'tests/start.test.js'],
    guidance: ['AGENTS.md'],
  }
  const p = store.add(path, settings, base)
  return { store, p, path, settings, base, prompts }
}
test('large goals prioritize reachable implementations over repeated documentation matches', (t) => {
  const { path, p } = setup(t)
  mkdirSync(join(path, 'client'))
  mkdirSync(join(path, 'opening-art'))
  const entry = 'index.html'
  const main = 'client/main.ts'
  const target = 'client/opening-wood.ts'
  writeFileSync(join(path, entry), '<script type="module" src="/client/main.ts"></script>')
  writeFileSync(join(path, main), "import { trees } from './opening-wood.js'\ntrees()")
  writeFileSync(join(path, target), 'export function trees() {}\n' + '// padding\n'.repeat(1500))
  const docs = Array.from({ length: 14 }, (_, i) => 'opening-art/board' + i + '.js')
  for (const doc of docs) writeFileSync(join(path, doc), '// opening scene\n'.repeat(800))
  commit(path)
  const base = inspect(path).base
  const project = { ...p, entry, editable: [entry, ...docs, main, target], contextFiles: [] }
  const goal = 'Make the opening scene more detailed'
  const { editable } = projectContext(project, base, goal)
  assert.ok(editable[target])
  assert.ok(editable[main])
  assert.ok(editable[entry])
  assert.ok(JSON.stringify(editable).length <= 90000)
  const omitted = docs.find((file) => !editable[file])!
  assert.ok(omitted)
  assert.ok(projectContext(project, base, goal + ' in ' + omitted).editable[omitted])
  const restricted = { ...project, editable: project.editable.filter((path) => path !== target) }
  assert.equal(projectContext(restricted, base, goal).editable[target], undefined)
})

test('local discovery traces a control to imports, dependents and tests without changing access', (t) => {
  const { path, base, p } = setup(t)
  const input = { path, base, entry: p.entry, staticSite: false, goal, readOnly: ['renderer.js'] }
  const result = discoverContext(input)
  const item = (path: string) => result.files.find((f) => f.path === path)
  assert.equal(result.scanned, 6)
  assert.equal(item('start.js')?.access, 'edit')
  assert.equal(item('start.js')?.line, 2)
  assert.match(item('renderer.js')!.reason, /Referenced by start.js/)
  assert.match(item('palette.ts')!.reason, /Referenced by renderer.js/)
  assert.equal(item('tests/start.test.js')?.test, true)
  assert.equal(item('tests/start.test.js')?.access, 'read')
  assert.equal(item('index.html')?.access, 'read')
  assert.equal(item('secrets.ts'), undefined)
  assert.doesNotMatch(JSON.stringify(result), /renderPanel|hidden-secret/)
  assert.throws(
    () => discoverContext({ ...input, goal: 'renderPanel', readOnly: ['renderer.js', 'start.js'] }),
    /No matching editable/,
  )
  assert.deepEqual(p.editable, ['start.js'])
})
test('discovery favors tests that import the same handler over incidental word matches', (t) => {
  const { path, p } = setup(t)
  writeFileSync(
    join(path, 'start.js'),
    "import { joinLobby } from './network'\nexport function joinGame(codes) { return joinLobby(codes) }",
  )
  writeFileSync(join(path, 'network.ts'), 'export function joinLobby(value) { return value }')
  writeFileSync(join(path, 'tests/join-lobby.test.js'), "import { joinLobby } from '../network'")
  writeFileSync(join(path, 'tests/join-roads.test.js'), '// join roads, reject blank values')
  commit(path)
  const { files } = discoverContext({
    path,
    base: inspect(path).base,
    entry: p.entry,
    staticSite: false,
    goal,
    readOnly: ['network.ts'],
  })
  assert.match(
    files.find((f) => f.path === 'tests/join-lobby.test.js')!.reason,
    /joinLobby from network.ts/,
  )
  assert.ok(!files.some((f) => f.path === 'tests/join-roads.test.js'))
})
test('preview, refinement and build agree on approved sources and include matches past the first 12k', async (t) => {
  const { store, p, base, prompts } = setup(t)
  const query = 'Improve the night beam'
  const { plan, readOnly } = projectContext(p, base, query)
  assert.match(readOnly['palette.ts'], /nightBeam/)
  assert.ok(readOnly['palette.ts'].length <= 12000)
  assert.equal(plan.files.find((f) => f.path === 'palette.ts')?.line, 2001)
  assert.equal(plan.files.find((f) => f.path === 'AGENTS.md')?.access, 'guide')
  const signal = new AbortController().signal
  await store.refine(
    p.id,
    {
      goal: query,
      agent: store.agent,
      version: p.version,
      contextBase: base,
      interview: false,
      answers: [],
      criteria: '',
      evidence: '',
    },
    signal,
  )
  const run = store.start(p.id, query, '', undefined, undefined, {
    contextPin: { version: p.version!, base },
  })
  const prompt = instructions(p, run, base, signal)
  assert.equal(prompts.length, 1)
  for (const text of [prompts[0], prompt]) {
    assert.ok(text.includes(JSON.stringify(plan)))
    assert.match(text, /nightBeam/)
    assert.doesNotMatch(text, /hidden-secret|do-not-send/)
  }
  assert.throws(() => propose(p, run, base, { 'renderer.js': 'oops' }), /Invalid edit/)
})
test('revoking a file or moving the branch invalidates preview and cached excerpts', (t) => {
  const { p, store, settings, path, base } = setup(t)
  const start = (version: string) =>
    store.start(p.id, goal, '', undefined, undefined, { contextPin: { version, base } })
  assert.match(projectContext(p, base, goal).readOnly['renderer.js'], /renderPanel/)
  const updated = store.configure(
    p.id,
    { ...settings, contextFiles: ['tests/start.test.js'] },
    base,
  )
  assert.throws(() => start(p.version!), /Refresh/)
  assert.equal(projectContext(updated, base, goal).readOnly['renderer.js'], undefined)
  writeFileSync(join(path, 'tests/start.test.js'), '// new test for blank codes')
  commit(path)
  assert.throws(() => start(updated.version!), /Refresh/)
  const next = inspect(path).base
  assert.match(projectContext(updated, next, goal).readOnly['tests/start.test.js'], /new test/)
  assert.throws(
    () => discoverContext({ path, base, entry: p.entry, staticSite: false, goal, readOnly: [] }),
    /Inspect it again/,
  )
})
test('all-files permission covers the scan, survives save, and can be narrowed again', async (t) => {
  const { store, p, path } = setup(t)
  for (let i = 0; i < 17; i++)
    writeFileSync(join(path, 'extra-' + i + '.js'), '// ' + 'x'.repeat(6500))
  writeFileSync(join(path, 'tests/AGENTS.md'), 'nested instructions')
  writeFileSync(join(path, 'auth.tokens.json'), 'private')
  commit(path)
  const scan = inspect(path)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  t.after(() => {
    server.close()
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  page.setDefaultTimeout(7500)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  const dialog = page.getByRole('dialog')
  const open = async () => {
    await button('Edit settings').click()
    await dialog.locator('summary').filter({ hasText: 'Files and permissions' }).click()
  }
  const save = async () => {
    await button('Save project').click()
    await dialog.waitFor({ state: 'hidden' })
  }
  const allow = button('Allow read & write to all files')
  await page.goto('http://127.0.0.1:' + port)
  await button('Projects').click()
  await open()
  await dialog.getByLabel('Filter files').fill('extra-1')
  await allow.click()
  assert.equal(await dialog.getByLabel('Filter files').inputValue(), '')
  assert.ok(await dialog.getByLabel('notes.ts', { exact: true }).isChecked())
  assert.equal(store.project(p.id), p)
  await button('Undo').click()
  await dialog.getByText('Read-only sources · 3 selected').waitFor()
  assert.equal(await dialog.getByLabel('Proof type').count(), 0)
  assert.equal(await dialog.getByLabel('Step 1', { exact: true }).count(), 0)
  await allow.click()
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await save()
  const saved = store.project(p.id)
  assert.deepEqual(saved.editable, scan.files)
  assert.equal(saved.editable.length, 23)
  assert.equal(saved.contextFiles, undefined)
  assert.deepEqual(saved.guidance, ['AGENTS.md'])
  assert.ok(!saved.repository && !saved.shareRuntime)
  assert.equal(git(path, 'status', '--porcelain'), '')
  const target = 'tests/start.test.js'
  assert.ok(saved.editable.indexOf(target) > 12)
  const run = { goal: 'Update ' + target, base: scan.base } as Parameters<Builder>[1]
  const packet = buildPacket(saved, run, scan.base, new AbortController().signal)
  assert.ok(packet.editable.includes(target))
  assert.ok(packet.editable.length < saved.editable.length)
  assert.ok(JSON.stringify(packet.files).length <= 90000)
  assert.doesNotMatch(packet.prompt, /hidden-secret|nested instructions|auth.tokens/)
  await open()
  assert.ok(await allow.isDisabled())
  await button('Clear selection').click()
  await dialog.getByRole('checkbox', { name: 'start.js', exact: true }).check()
  await save()
  assert.deepEqual(store.project(p.id).editable, ['start.js'])
  assert.throws(
    () => propose(store.project(p.id), run, scan.base, { [target]: 'changed' }),
    /Invalid edit/,
  )
})

test('mobile settings stage suggestions and refinement reads approved files from the latest commit', async (t) => {
  const { store, p, path, prompts } = setup(t)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  t.after(() => {
    server.close()
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(7000)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  const expand = (hasText: string) => page.locator('summary').filter({ hasText }).first().click()
  await page.goto('http://127.0.0.1:' + port)
  await button('Projects').click()
  await button('Edit settings').click()
  await expand('Files and permissions')
  await expand('Find files for a task')
  await page.getByLabel('Example prompt').fill(goal)
  await button('Scan locally').click()
  await button('Use suggested files').click()
  assert.equal(store.project(p.id), p)
  await button('Save project').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.ok(store.project(p.id).contextFiles?.includes('index.html'))
  await button('New task').click()
  await page.getByLabel('Planning message').fill(goal)
  assert.equal(await page.getByText('Project context', { exact: true }).count(), 0)
  assert.ok(await page.getByRole('main').evaluate((el) => el.scrollWidth <= el.clientWidth))
  writeFileSync(join(path, 'renderer.js'), 'export const renderPanel = () => true')
  commit(path)
  await button('More planning options').click()
  await button('Improve prompt').click()
  await button('Use prompt').waitFor()
  assert.equal(prompts.length, 1)
})

test('opt-in control observations change ranking only within approved context', async (t) => {
  const { store, p, path, settings } = setup(t)
  writeFileSync(
    join(path, 'index.html'),
    '<button id="submitParty">Embark</button><input id="hiddenToken" type="hidden" placeholder="Embark"><input id="notALabel" value="Embark">',
  )
  writeFileSync(join(path, 'route.ts'), "document.getElementById('submitParty')?.focus()")
  writeFileSync(join(path, 'notes.ts'), 'hiddenToken notALabel')
  commit(path)
  const base = inspect(path).base
  const project = store.configure(
    p.id,
    {
      ...settings,
      shareRuntime: true,
      visible: ['button'],
      contextFiles: [...settings.contextFiles, 'route.ts', 'notes.ts'],
      runner: { kind: 'browser', steps: [{ visible: 'button' }] },
    },
    base,
  )
  const { observedProject } = await import('../server/verify.ts')
  const observed = await observedProject(project, base, new AbortController().signal)
  const raw = projectContext(project, base, 'Embark')
  const ranked = projectContext(observed, base, 'Embark')
  assert.equal(raw.readOnly['route.ts'], undefined)
  assert.ok(ranked.readOnly['route.ts'])
  assert.deepEqual(ranked.plan.runtime?.added, ['route.ts'])
  assert.deepEqual(ranked.plan.runtime?.matched, ['Embark'])
  assert.match(ranked.plan.files.find((f) => f.path === 'route.ts')!.reason, /submitParty/)
  assert.equal(ranked.readOnly['notes.ts'], undefined)
  assert.deepEqual(projectContext({ ...observed, shareRuntime: false }, base, 'Embark'), raw)
  assert.equal(
    projectContext({ ...observed, contextFiles: ['notes.ts'] }, base, 'Embark').readOnly[
      'route.ts'
    ],
    undefined,
  )
})
