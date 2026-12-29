import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git, blob, inspect } from '../server/git.ts'
import { codex } from '../server/builder.ts'
import { configure, discover } from '../server/profile.ts'
import { access, control } from '../server/standing.ts'
import { nextDaily } from '../server/autonomy.ts'
import { fixture, goal, fix, suggestion } from './autonomy-fixture.ts'
import { renderer } from './weather-fixture.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}
function setup(t: TestContext, now?: () => number) {
  const f = fixture({ now })
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  return f
}
test('a standing goal builds and verifies a project larger than 128 MiB', async (t) => {
  const { store, repo, prompts, create } = setup(t)
  const asset = join(repo, 'asset.bin')
  writeFileSync(asset, Buffer.alloc(8 * 1024 * 1024))
  // A single stored Git object is exported once for each path.
  for (let n = 1; n < 17; n++) linkSync(asset, join(repo, 'asset' + n + '.bin'))
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Large assets',
  )
  create()
  await store.autonomy.tick()
  const session = store.autonomy.data.sessions[0]
  assert.equal(store.state.runs[0]?.status, 'review', store.state.runs[0]?.error ?? session.reason)
  assert.equal(session.calls, 3)
  assert.equal(prompts.length, 3)
})

test('Explore leaves canvas lighting for manual review and still checks the project', async (t) => {
  const { store, create, builder, repo } = setup(t)
  const base = git(repo, 'rev-parse', 'HEAD')
  const visual = {
    ...fix,
    goal: 'Light the road ahead.',
    test: 'Compare the light on the road at night and in daylight.',
    interactive: false,
    manual: true,
    navigation: [{ click: '#rain' }, { visible: '#scene' }],
  }
  builder.ask = async (prompt) => {
    assert.ok(prompt.startsWith('Discover'), 'No DOM demo can prove canvas lighting')
    assert.match(prompt, /canvas or WebGL/)
    assert.match(prompt, /"manual":true/)
    return JSON.stringify([visual])
  }
  create({ goal: 'Improve the night ride' })
  await store.autonomy.tick()
  const [run] = store.state.runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.verification?.manual, visual.test)
  assert.deepEqual(
    run.verification?.navigation,
    visual.navigation.map((step) => JSON.stringify(step)),
  )
  assert.ok(run.verification?.observations.length)
  assert.equal(run.feature, undefined)
  assert.equal(run.repaired, undefined)
  assert.equal(store.autonomy.data.sessions[0].calls, 2)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('standing goals allow visual improvements and explain why discovery stopped', async (t) => {
  const { store, create, builder, p } = setup(t)
  for (const [raw, reason] of [
    ['[{"skip":"missing_context"}]', /more context/],
    ['[]', /no ideas and gave no reason/],
    ['[{"skip":"made_up"}]', /Invalid discovery response/],
    [JSON.stringify([suggestion]), /Suggestions only/],
  ] as const) {
    builder.ask = async (prompt) => {
      assert.match(prompt, /visual improvements/)
      assert.match(prompt, /interactive:false/)
      assert.match(prompt, /more detailed/)
      return raw
    }
    create({ goal: 'Make the opening scene more detailed' })
    await store.autonomy.tick()
    const session = store.autonomy.data.sessions[0]
    assert.match(session.reason, reason)
    assert.equal(session.calls, 1)
    assert.equal(session.objectives, 0)
    if (!raw.includes('made_up')) {
      const sources = session.findings[0].discoverySources!
      assert.equal(sources.total, p.editable.length)
      assert.deepEqual(sources.paths, p.editable)
    }
  }
  assert.equal(store.state.runs.length, 0)
})

test('Autopilot requires explicit opt-in, respects source evidence and never invents a goal', async (t) => {
  const { store, settings, create, builder } = setup(t)
  const submit = (extra: object) =>
    control.parse({ action: 'create', settings: { ...settings(), ...extra } })
  assert.throws(() => submit({ goal: '  ' }))
  assert.throws(() => submit({ mode: 'wildcard' }))
  assert.throws(() => submit({ mode: 'other', goal: '' }))
  assert.doesNotThrow(() => submit({ mode: 'wildcard', goal: undefined }))
  builder.ask = async () => JSON.stringify([{ ...fix, file: 'private.js' }, suggestion])
  create({ mode: 'wildcard', goal: '' })
  await store.autonomy.tick()
  const [session] = store.autonomy.data.sessions
  assert.equal(session.calls, 1)
  assert.equal(session.objectives, 0)
  assert.match(session.findings[0].ideas[0].reason, /Outside permitted/)
  assert.match(session.findings[0].ideas[1].reason, /owner judgment/)
  builder.ask = async () => '[]'
  create({ mode: 'wildcard', goal: '' })
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions[0].findings[0].ideas.length, 0)
  assert.equal(store.state.runs.length, 0)
})

test('Autopilot will not build on missing guidance references or an untestable fix', async (t) => {
  const { store, p, repo, builder, create } = setup(t)
  const { profile, base } = inspect(repo)
  const wildcard = {
    principles: ['Honor the user’s selection.'],
    goals: ['Restore the last choice on reload.'],
  }
  store.configure(p.id, { ...profile, wildcard }, base)
  builder.ask = async () => JSON.stringify([fix, { ...suggestion, principle: 1, projectGoal: 9 }])
  create({ mode: 'wildcard', goal: '' })
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions[0].objectives, 0)
  for (const item of store.autonomy.data.sessions[0].findings[0].ideas)
    assert.match(item.reason, /Autopilot guidance/)
  builder.ask = async () =>
    JSON.stringify([{ ...fix, principle: 1, projectGoal: 1, kind: 'fix', interactive: false }])
  create({ mode: 'wildcard', goal: '' })
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].findings[0].ideas[0].reason, /interactive check/)
  assert.equal(store.state.runs.length, 0)
  let request = ''
  builder.ask = async (text) => {
    request = text
    return '[]'
  }
  create()
  await store.autonomy.tick()
  assert.ok(!request.includes(wildcard.principles[0]))
})

test('Autopilot can be scheduled, reused and verified without a user objective', async (t) => {
  const { store, repo, prompts, builder } = setup(t)
  const principle = 'Keep the user’s weather choice.'
  const metric = 'Weather — Restore the selected mode on first reload.'
  const ask = builder.ask!
  builder.ask = async (...args) => {
    if (!args[0].startsWith('Discover')) return ask(...args)
    prompts.push(args[0])
    return JSON.stringify([{ ...fix, kind: 'fix', principle: 1, projectGoal: 1 }])
  }
  const initial = git(repo, 'rev-parse', 'HEAD')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await click('Projects')
  await click('Edit settings')
  const dialog = page.getByRole('dialog')
  await dialog.locator('summary').filter({ hasText: 'Goals and principles' }).click()
  await dialog.getByLabel('Design principles').fill(principle)
  await dialog.getByLabel('Project goals').fill(metric)
  await click('Save project')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(store.state.projects[0].wildcard, { principles: [principle], goals: [metric] })
  await click('New task')
  await page.getByRole('radio', { name: 'Explore' }).check()
  const standing = page.getByRole('radio', { name: 'Explore' })
  const wildcard = page.getByRole('radio', { name: 'Autopilot' })
  const field = page.getByLabel('What would you like to accomplish?')
  assert.ok(await standing.isChecked())
  await field.fill('Private unsubmitted draft')
  await page.getByLabel('Areas to avoid').fill('Keep the theme intact.')
  await wildcard.check()
  assert.ok(await field.isHidden())
  await standing.check()
  assert.equal(await field.inputValue(), 'Private unsubmitted draft')
  await wildcard.check()
  await page.locator('.task-fields .auto-meta').waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('When', { exact: true }).selectOption('daily')
  await page.locator('input[type=datetime-local]').fill('2099-06-15T12:15')
  await click('Schedule daily task')
  await page.getByText(/Next window/).waitFor()
  assert.equal(store.autonomy.data.plans[0].mode, 'wildcard')
  assert.equal(store.autonomy.data.plans[0].goal, '')
  await click('Stop')
  await page.getByText('Stopped', { exact: true }).waitFor()
  await click('Use again')
  assert.ok(await wildcard.isChecked())
  assert.equal(await page.getByLabel('Areas to avoid').inputValue(), 'Keep the theme intact.')
  await click('Start task')
  await page.getByRole('button', { name: 'View change' }).waitFor({ timeout: 120000 })
  const [run] = store.state.runs
  assert.equal(run.status, 'review')
  assert.equal(run.goal, fix.goal)
  assert.equal(run.feature!.requirements[0].label, fix.test)
  assert.equal(store.autonomy.data.sessions[0].calls, 3)
  assert.ok(run.defect)
  assert.ok(run.checks?.includes('Defect reproduced on Before and fixed on After'))
  const [picked] = store.autonomy.data.sessions[0].findings[0].ideas
  assert.equal(picked.principleText, principle)
  assert.equal(picked.goalText, metric)
  assert.ok(prompts[0].includes(metric))
  assert.ok(prompts[1].includes(principle))
  assert.match(prompts[0], /You choose the objective/)
  assert.match(prompts[1], /Keep the theme intact/)
  assert.doesNotMatch(prompts.join(' '), /Private unsubmitted draft|Standing goal:/)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), initial)
  await click('View change')
  await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  await click('Autopilot · External agent')
  await page.getByText('Autopilot · Source evidence', { exact: true }).waitFor()
  await page.getByText('Design principle · ' + principle, { exact: true }).waitFor()
  await page.getByText('Project goal · ' + metric, { exact: true }).waitFor()
  await page.getByText(fix.evidence, { exact: true }).first().waitFor()
})

test('the project inventory is the permission boundary for large standing goals', (t) => {
  const { settings } = setup(t)
  const entries = [
    'index.html',
    ...Array.from({ length: 2000 }, (_, i) => 'src/module-' + i + '.js'),
  ].map((path) => ({ path, size: 30 }))
  const scan = discover('demo', 'a'.repeat(40), entries, {
    'index.html': '<main></main><script></script>',
  })
  const project = configure(scan, 'large', { ...scan.profile, editable: scan.files })
  const action = control.parse({
    action: 'create',
    settings: settings({
      projects: [{ id: project.id, version: project.version!, files: project.editable }],
    }),
  })
  assert.equal(action.action, 'create')
  if (action.action !== 'create') throw Error('Missing plan')
  const [scope] = action.settings.projects
  assert.equal(scope.files.length, 2001)
  access(project, scope)
  assert.throws(
    () => access(project, { ...scope, files: [...scope.files, 'other.js'] }),
    /permissions/,
  )
  assert.throws(
    () => access(project, { ...scope, files: [...scope.files, scope.files[0]] }),
    /permissions/,
  )
})

test('standing goals inherit every approved file from project settings and preserve the permissions on reuse', async (t) => {
  const { store, repo, p, prompts, another } = setup(t)
  const other = another()
  other.name = 'Other project'
  for (let i = 0; i < 18; i++)
    writeFileSync(join(repo, 'module-' + i + '.js'), '// ' + 'x'.repeat(6200))
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'More files',
  )
  const { files, profile, base } = inspect(repo)
  const approved = files.filter((path) => path !== 'weather.js')
  store.configure(p.id, { ...profile, editable: approved }, base)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const activeName = store.project(p.id).name
  await click('Switch project · All projects')
  await click(activeName)
  await click('New task')
  await page.getByRole('radio', { name: 'Explore' }).check()
  await page
    .getByLabel('What would you like to accomplish?')
    .fill('Review module-9.js and index.html')
  await page.locator('.task-fields .auto-meta').waitFor()
  const selection = page
    .getByRole('main')
    .getByText(approved.length + ' approved files', { exact: false })
  await selection.waitFor()
  assert.equal(await page.getByRole('checkbox').count(), 0)
  assert.equal(await page.getByRole('spinbutton').count(), 1)
  assert.equal(await page.getByLabel('Minutes').inputValue(), '30')
  for (const hidden of [
    'Editable files',
    'Optional context',
    'Allowed strategies',
    'Limits per session',
  ])
    assert.equal(await page.getByText(hidden, { exact: true }).count(), 0)
  await page.getByLabel('When', { exact: true }).selectOption('daily')
  await page.locator('input[type=datetime-local]').fill('2099-06-15T12:15')
  await click('Schedule daily task in ' + activeName)
  await page.getByText(/Next window/).waitFor()
  assert.deepEqual(store.autonomy.data.plans[0].projects[0].files, approved)
  assert.deepEqual(
    store.autonomy.data.plans[0].projects.map((scope) => scope.id),
    [p.id],
  )
  await click('Switch project · ' + activeName)
  await click('Other project')
  await page.getByText('No scheduled tasks yet').waitFor()
  assert.equal(await page.locator('.scope-switch').innerText(), other.name)
  assert.equal(await page.getByText(/Next window/).count(), 0)
  await click('Switch project · Other project')
  await click('All projects')
  await page.getByText(/Next window/).waitFor()
  await click('Use again')
  assert.equal(await page.locator('.objective-project strong').innerText(), activeName)
  assert.equal(await page.locator('.scope-switch').innerText(), 'All projects')
  assert.ok(await page.getByRole('radio', { name: 'Explore' }).isChecked())
  assert.equal(
    await page.getByLabel('What would you like to accomplish?').inputValue(),
    'Review module-9.js and index.html',
  )
  await selection.waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('Start task in ' + activeName)
  for (let i = 0; i < 100 && !prompts.length; i++) await wait(50)
  const data = JSON.parse(prompts[0].split('\n').at(-1)!)
  assert.ok(data.files['module-9.js'])
  assert.ok(!data.files['weather.js'])
  assert.ok(JSON.stringify(data.files).length <= 90000)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('Autonomy starts with a standing goal in the UI, finds a real defect and leaves a single verified change for approval', async (t) => {
  const { store, repo, prompts } = setup(t)
  const initial = git(repo, 'rev-parse', 'HEAD')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing local port')
  port = address.port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await click('New task')
  await page.getByRole('radio', { name: 'Explore' }).check()
  await page.getByLabel('What would you like to accomplish?').fill(goal)
  await page.locator('.task-fields .auto-meta').waitFor()
  await page.getByText('2 approved files', { exact: false }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('When', { exact: true }).selectOption('daily')
  await page.locator('input[type=datetime-local]').fill('2099-06-15T12:15')
  await click('Schedule daily task')
  await page.getByText(/Next window/).waitFor()
  await click('Pause')
  await click('Resume')
  await click('Stop')
  await page.getByText('Stopped', { exact: true }).waitFor()
  assert.equal(prompts.length, 0)
  await click('Use again')
  await click('Start task')
  await page.getByRole('button', { name: 'View change' }).waitFor({ timeout: 120000 })
  const [session] = store.autonomy.data.sessions
  const [run] = store.state.runs
  assert.equal(session.calls, 3)
  await page.getByText('Discovery received 2 of 2 approved files').waitFor()
  assert.equal(prompts.length, 3)
  assert.ok(prompts[0].includes(goal))
  assert.ok(!prompts[0].includes(fix.goal))
  assert.equal(run.goal, fix.goal)
  assert.equal(run.autonomy, session.id)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.feature!.requirements[0].label, fix.test)
  assert.equal(session.findings[0].ideas[1].reason, 'Needs owner judgment.')
  assert.equal(blob(repo, run.candidate!, 'weather.js').toString(), renderer)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), initial)
  await click('Dismiss idea')
  await page.getByText('Dismissed · ' + suggestion.goal).waitFor()
  await click('View change')
  await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  assert.equal(await page.locator('article.review').count(), 1)
  await click('Explore · External agent')
  await page.getByText(fix.evidence, { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  store.decide(run.id, 'approve', '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
})
test('Autonomy skips pending reviews and continues on the next project within shared limits', async (t) => {
  const { store, p, another, create, builder } = setup(t)
  const second = another()
  const held = store.start(p.id, 'Manual review', '')
  held.status = 'review'
  store.active.delete(held.id)
  builder.ask = async () => '[]'
  create()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions[0].calls, 0)
  assert.match(store.autonomy.data.sessions[0].reason, /Pending review/)
  create({ pending: 2 })
  await store.autonomy.tick()
  const session = store.autonomy.data.sessions[0]
  assert.match(session.findings[0].note, /busy/)
  assert.equal(session.findings[1].project, second.id)
  assert.equal(session.calls, 1)
  assert.equal(session.objectives, 0)
  assert.equal(store.occupiedSlots, 0)
})
test('Autonomy filters private context, disallows permission changes and remembers dismissed and rejected ideas', async (t) => {
  const { store, p, settings, create, builder } = setup(t)
  const scope = settings().projects[0]
  assert.throws(() => create({ projects: [{ ...scope, files: ['secret.txt'] }] }), /permissions/)
  store.state.preferences = {
    [p.id]: { version: 1, rules: [{ id: 'one', text: 'private preference' }] },
  }
  const prompts: string[] = []
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify([suggestion, { ...fix, file: 'secret.txt' }])
  }
  create({ projects: [{ ...scope, files: ['weather.js'] }] })
  await store.autonomy.tick()
  const found = store.autonomy.data.sessions[0].findings[0]
  assert.equal(store.state.runs.length, 0)
  assert.doesNotMatch(prompts[0], /North Coast|private preference/)
  assert.match(found.ideas.find((i) => i.file === 'secret.txt')!.reason, /Outside/)
  store.autonomy.control({
    action: 'dismiss',
    id: found.ideas.find((i) => i.file === 'weather.js')!.id,
  })
  const manual = store.start(p.id, fix.goal, '')
  manual.status = 'rejected'
  manual.reason = 'Keep the old controls.'
  store.active.delete(manual.id)
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    return JSON.stringify([fix, { ...suggestion, confidence: 3 }])
  }
  create({ inputs: ['preferences', 'decisions'] })
  await store.autonomy.tick()
  assert.match(prompts[1], /private preference/)
  assert.match(prompts[1], /Keep the old controls/)
  assert.equal(store.autonomy.data.sessions[0].findings[0].ideas.length, 0)
  assert.match(store.autonomy.data.sessions[0].reason, /filtering repeated/)
  assert.equal(store.state.runs.length, 1)
})
test('Autonomy reserves discovery before dispatch and rejects duplicate wakeups, manual races and replay after a restart', async (t) => {
  const { store, create, p, root, builder } = setup(t)
  let calls = 0
  const gate = deferred<string>()
  builder.ask = async () => {
    calls++
    return gate.promise
  }
  const plan = create()
  const task = store.autonomy.tick()
  assert.equal(store.occupiedSlots, 1)
  assert.equal(JSON.parse(readFileSync(store.file, 'utf8')).autonomy.sessions[0].calls, 1)
  assert.throws(() => store.start(p.id, goal, ''), /busy/)
  store.autonomy.control({ action: 'create', settings: plan })
  await store.autonomy.tick()
  const dir = join(root, 'restart')
  cpSync(store.file, join(dir, 'state.json'))
  const restart = new Store(dir, builder)
  await restart.autonomy.tick()
  assert.match(restart.autonomy.data.sessions[0].reason, /restart/)
  assert.equal(calls, 1)
  store.autonomy.control({ action: 'stop', id: plan.id })
  gate.resolve(JSON.stringify([fix]))
  await task
  assert.match(store.autonomy.data.sessions[0].reason, /Stopped/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(store.occupiedSlots, 0)
})
test('A stop during implementation cancels the session and prevents late commits', async (t) => {
  const { store, create, builder, repo } = setup(t)
  const entered = deferred<void>()
  store.builder = Object.assign(
    async () => {
      entered.resolve()
      await wait(20)
      return { 'weather.js': renderer }
    },
    { ask: builder.ask },
  )
  create()
  const task = store.autonomy.tick()
  await entered.promise
  store.decide(store.state.runs[0].id, 'cancel', '')
  await task
  assert.equal(store.state.runs[0].status, 'cancelled')
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
  assert.equal(store.autonomy.data.plans[0].stopped, true)
  assert.equal(store.occupiedSlots, 0)
})
test('Scheduled work uses local time, skips missed windows, waits for capacity and never changes connection', async (t) => {
  let now = Date.parse('2026-03-28T07:00Z')
  const { store, create, prompts, builder } = setup(t, () => now)
  const at = '2026-03-28T09:00'
  const plan = create({ when: 'daily', at })
  assert.equal(store.autonomy.data.plans[0].next, Date.parse('2026-03-28T08:00Z'))
  assert.equal(
    nextDaily(at, plan.zone, Date.parse('2026-03-28T08:01Z')),
    Date.parse('2026-03-29T07:00Z'),
  )
  assert.equal(nextDaily('2026-03-28T02:30', plan.zone, now), Date.parse('2026-03-30T00:30Z'))
  now = Date.parse('2026-03-28T08:08Z')
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /expired/)
  store.autonomy.control({ action: 'pause', id: plan.id })
  now = Date.parse('2026-03-29T07:00Z')
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  store.autonomy.control({ action: 'resume', id: plan.id })
  store.active.set('other', new AbortController())
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  store.active.delete('other')
  store.builder = codex
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /unavailable/)
  assert.equal(prompts.length, 0)
  store.builder = builder
  builder.ask = async () => '[]'
  create({ when: 'available' })
  await store.autonomy.tick()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 3)
  assert.equal(store.autonomy.data.sessions[0].calls, 1)
})
test('Autonomy enforces time and call budgets, and cannot edit files outside the owner selection', async (t) => {
  let now = Date.now()
  const { store, create, prompts, settings, builder, repo } = setup(t, () => now)
  create({ calls: 1 })
  await store.autonomy.tick()
  assert.equal(prompts.length, 1)
  assert.match(store.autonomy.data.sessions[0].reason, /Too few/)
  assert.equal(store.state.runs.length, 0)
  builder.ask = async () => {
    now += 61000
    return JSON.stringify([fix])
  }
  create({ minutes: 1 })
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /Time budget/)
  builder.ask = async () => JSON.stringify([fix])
  store.builder = Object.assign(async () => ({ 'index.html': 'unauthorized' }), {
    ask: builder.ask,
  })
  create({ projects: [{ ...settings().projects[0], files: ['weather.js'] }] })
  await store.autonomy.tick()
  assert.match(store.state.runs[0].error!, /Invalid edit/)
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
  assert.throws(() => store.decide(store.state.runs[0].id, 'approve', ''))
})

test('A malformed browser plan must respect a zero retry budget', async (t) => {
  const { store, create, builder, prompts, repo } = setup(t)
  const ask = builder.ask!
  builder.ask = async (prompt, signal) =>
    prompt.startsWith('Discover') ? ask(prompt, signal) : 'bad demo'
  create({ retries: 0 })
  const base = git(repo, 'rev-parse', 'HEAD')
  await store.autonomy.tick()
  const run = store.state.runs[0]
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Retry limit/)
  assert.equal(run.usage?.calls, 2, 'The blocked retry is not a provider call')
  assert.equal(store.autonomy.data.sessions[0].calls, 3)
  assert.equal(store.autonomy.data.sessions[0].retries, 0)
  assert.equal(prompts.length, 2)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
})

test('Autonomy expires a missed one-time session and never queues a late discovery', async (t) => {
  let now = Date.parse('2026-03-28T07:00Z')
  const { store, create, prompts } = setup(t, () => now)
  create({ when: 'once', at: '2026-03-28T09:00' })
  now = Date.parse('2026-03-28T08:01Z')
  store.active.set('other', new AbortController())
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 0)
  now += 5 * 60000
  store.active.clear()
  await store.autonomy.tick()
  await store.autonomy.tick()
  assert.equal(store.autonomy.data.sessions.length, 1)
  assert.match(store.autonomy.data.sessions[0].reason, /expired/)
  assert.equal(prompts.length, 0)
})

test('One autonomy session produces independent evidence on two projects in sequence', async (t) => {
  const { store, another, create } = setup(t)
  another()
  create({ pending: 2, objectives: 2, calls: 6 })
  await store.autonomy.tick()
  const [session] = store.autonomy.data.sessions
  assert.equal(session.calls, 6)
  assert.equal(session.objectives, 2)
  assert.equal(store.state.runs.length, 2)
  for (const run of store.state.runs) {
    assert.equal(run.status, 'review', run.error)
    assert.equal(run.autonomy, session.id)
    assert.equal(git(store.project(run.project).path, 'rev-parse', 'HEAD'), run.base)
    assert.ok(run.checks?.length)
  }
  assert.equal(store.occupiedSlots, 0)
})
