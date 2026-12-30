import { chooseExtras, planned, warning } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../server/git.ts'
import { commandResult } from '../server/workspace.ts'
import { Store } from '../server/store.ts'
import { setAcceptance, parseAcceptance } from '../server/feature.ts'
import type { Run, Runner } from '../src/model.ts'
import type { OwnerProof } from '../server/proof.ts'
import { ownerFeature } from '../server/proof.ts'
import { demonstrate } from '../server/providers/demo.ts'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'

function example(t: TestContext, runner: Runner, source: string, proof: OwnerProof) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-guard-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'repo')
  git(root, 'init', '-b', 'main', 'repo')
  const entry = runner.kind === 'cli' ? 'report.mjs' : 'index.html'
  writeFileSync(join(path, entry), source)
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Local', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  let content = ''
  const store = new Store(root, async () => ({ [entry]: content }))
  const p = store.add(
    path,
    {
      entry,
      runner,
      editable: [entry],
      visible: runner.kind === 'cli' ? [] : ['h1'],
      name: 'Fixture',
    },
    git(path, 'rev-parse', 'HEAD'),
  )
  async function tryIt(body: string, useProof = true) {
    content = body
    const run = store.start(
      p.id,
      'Correct a reported failure',
      '',
      undefined,
      undefined,
      useProof ? { proof, defect: proof.kind === 'browser' } : {},
    )
    await store.execute(run)
    return run
  }
  return { store, p, tryIt }
}
test('A targeted example distinguishes a button change from unrelated or partially matching text', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const check = ownerFeature({
    kind: 'browser',
    cases: [{ click: '#rain', within: '#rain', result: 'Clear' }],
  })
  const label = (word: string) =>
    page.setContent(`<p>Clear skies</p>
    <button id="rain" onclick="this.textContent='${word}'">Rain</button>`)
  const signal = new AbortController().signal
  await label('Clear')
  const transitions = new Map<number, string>()
  await demonstrate(page, check, signal, { record: transitions })
  assert.equal(transitions.size, 1)
  await label('Clear later')
  assert.ok((await demonstrate(page, check, signal, { replay: transitions })).difference)
  await page.setContent('<button id="rain">Rain</button><button>Clear</button>')
  const ambiguous = ownerFeature({
    kind: 'browser',
    cases: [{ click: '#rain', within: 'button', result: 'Clear' }],
  })
  await assert.rejects(demonstrate(page, ambiguous, signal), /one visible result/)
})
test('A mobile owner can import evidence and refine a failure without manually configuring a check', async (t) => {
  const proof: OwnerProof = { kind: 'startup', error: 'missing theme', result: 'Ready' }
  const { p, store } = example(
    t,
    { kind: 'browser', steps: [{ visible: 'h1' }] },
    '<script>throw Error("missing theme")</script>',
    proof,
  )
  p.shareRuntime = true
  const prompts: string[] = []
  store.builder = async (_p, r) => {
    assert.equal(r.proof, undefined)
    assert.equal(r.defect, false)
    assert.match(r.evidence!, /trace-503/)
    return { 'index.html': '<h1>Ready</h1>' }
  }
  store.builder.ask = async (prompt) => {
    prompts.push(prompt)
    if (prompt.includes('Before implementation'))
      return JSON.stringify([
        {
          label: 'The app loads successfully',
          interactive: false,
          startup: { error: 'missing theme', result: 'Ready' },
        },
      ])
    if (prompt.includes('Design a short')) return JSON.stringify([{ test: 1, text: 'Ready' }])
    return JSON.stringify({
      goal: 'Recover after a missing theme',
      assumption: 'Keep the original settings.',
      questions: [],
    })
  }
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    for (const active of store.active.values()) active.abort()
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(9000)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await page.goto('http://127.0.0.1:' + port)
  await click('New task')
  await page.getByLabel('Planning message').fill('Fix startup')
  assert.equal(await page.getByText('Pin a check').count(), 0)
  assert.equal(await page.locator('[name="defect"]').count(), 0)
  await page.getByText('Add evidence').click()
  await page.getByLabel('Import a local crash report').setInputFiles({
    name: 'crash.log',
    mimeType: 'text/plain',
    buffer: Buffer.from('trace-503: missing theme'),
  })
  await page.getByText('Evidence attached').waitFor()
  assert.equal(prompts.length, 0)
  await click('More planning options')
  await click('Improve prompt')
  await page.getByLabel('Proposed outcome').waitFor()
  assert.match(prompts[0], /trace-503/)
  assert.ok(!prompts[0].includes(JSON.stringify(proof)))
  assert.ok(!prompts[0].includes('observedApp'))
  await page.getByLabel('Planning message').fill('Fix the startup error and show Ready')
  assert.equal(await page.getByLabel('Proposed outcome').count(), 0)
  assert.ok(await page.locator('main.task-page').evaluate((el) => el.clientWidth >= el.scrollWidth))
  assert.equal(prompts.length, 1)
  assert.equal(store.state.runs.length, 0)
  await chooseExtras(page, planned)
  await click('Start task')
  await page.locator('main.task-page').waitFor({ state: 'detached' })
  const until = Date.now() + 60000
  while (store.active.size && Date.now() < until) await page.waitForTimeout(100)
  const [run] = store.state.runs
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks!.join(' '), /Original scenario skipped because startup failed/)
  assert.equal(git(p.path, 'rev-parse', 'HEAD'), run.base)
})
test('Automatic reproduction respects the objective and cannot substitute an invented startup error', () => {
  const download = { goal: 'Retry a sound when its download fails after a lost connection' } as Run
  setAcceptance(download, [{ interactive: true, label: 'Continue to the scene' }])
  assert.equal(download.defect, false)
  const dialog = { goal: 'Fix spacing in the header' } as Run
  setAcceptance(dialog, [{ interactive: false, label: 'More room above the title' }])
  assert.equal(dialog.defect, false)
  const broken = { goal: 'Submit should no longer clear the next entry' } as Run
  setAcceptance(broken, [{ interactive: true, reproduce: true, label: 'Keep the next entry' }])
  assert.equal(broken.defect, true)
  const candidate = {
    label: 'Loads',
    interactive: false,
    startup: { error: 'theme error', result: 'Ready' },
  }
  assert.throws(
    () => setAcceptance({ goal: 'Fix startup' } as Run, [candidate]),
    /reported exception/,
  )
  assert.throws(
    () => setAcceptance({ goal: 'Fix startup and show Ready' } as Run, [candidate]),
    /reported exception/,
  )
  assert.throws(
    () => parseAcceptance(JSON.stringify([{ ...candidate, interactive: true }])),
    /compatible/,
  )
  assert.throws(
    () =>
      parseAcceptance(JSON.stringify([{ interactive: false, label: 'Loads', reproduce: true }])),
    /compatible/,
  )
})
test('A sandbox launch error cannot serve as a matching CLI failure', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-launch-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  await assert.rejects(
    commandResult(root, ['slopworks-missing-executable'], new AbortController().signal),
    /Command isolation failed/,
  )
})
test('CLI reproduction matches the exit and diagnostic, saves a guard and rejects recurrence', async (t) => {
  const proof: OwnerProof = { kind: 'cli', code: 3, error: 'missing distance', result: 'Total 14' }
  const { store, p, tryIt } = example(
    t,
    { kind: 'cli', command: ['node', 'report.mjs'] },
    "console.error('missing distance');process.exit(3)",
    proof,
  )
  proof.code = 4
  assert.match(warning(store, await tryIt("console.log('Total 14')")), /Defect not reproduced/)
  proof.code = 3
  const run = await tryIt("console.log('Total 14')")
  assert.equal(run.status, 'review', run.error)
  assert.ok(run.checks?.some((c) => c.includes('exit 3')))
  assert.ok(!run.checks?.some((c) => c.includes('Both commands')))
  store.decide(run.id, 'approve', '', undefined, undefined, undefined, true)
  assert.equal(p.regressions?.[0].source, run.id)
  assert.match(warning(store, await tryIt("console.log('Total 12')", false)), /Saved regression/)
})
test('startup requires the specified exception, recovery on both views and all candidate checks', async (t) => {
  const { store, tryIt } = example(
    t,
    { kind: 'browser', steps: [{ visible: 'h1' }] },
    '<script>throw Error("bad theme")</script>',
    { kind: 'startup', error: 'bad theme', result: 'Ready' },
  )
  assert.match(warning(store, await tryIt('<h1>Incorrect</h1>')), /Expected successful startup/)
  const run = await tryIt('<h1>Ready</h1>')
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks!.join(' '), /Original scenario skipped/)
  assert.doesNotMatch(run.checks!.join(' '), /scenario steps passed on both/)
})
test('startup proof cannot launder unrelated exceptions', async (t) => {
  const { store, tryIt } = example(
    t,
    { kind: 'browser', steps: [{ visible: 'h1' }] },
    '<script>throw Error("other")</script>',
    { kind: 'startup', error: 'bad theme', result: 'Ready' },
  )
  assert.match(warning(store, await tryIt('<h1>Ready</h1>')), /Defect not reproduced/)
})
test('a seeded game fix needs one new result and a preserved result for the other player', async (t) => {
  const game = (host: string, guest: string) =>
    `<h1>Relay</h1><p></p><script>const role=new URLSearchParams(location.search).get("role");Object.assign(document.body.dataset,{role,seed:"23"});document.querySelector("p").textContent=role==="host"?"${host}":"${guest}"</script>`
  const { store, tryIt } = example(
    t,
    {
      kind: 'game',
      seed: 23,
      steps: [
        { role: 'host', visible: 'h1' },
        { role: 'guest', visible: 'h1' },
      ],
    },
    game('Ready', 'Connecting'),
    { kind: 'game', role: 'guest', result: 'Online', preserve: 'Ready' },
  )
  assert.match(warning(store, await tryIt(game('Lost', 'Online'))), /preserved host/)
  const run = await tryIt(game('Ready', 'Online'))
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks!.join(' '), /guest .*missing before and present after/)
})
test('owner-pinned browser interactions bypass model planning and reject a broken neighbor', async (t) => {
  const html = (body: string) =>
    `<h1>Join</h1><input><button onclick="${body}">Go</button><output></output>`
  const { store, tryIt } = example(t, { kind: 'browser', steps: [{ visible: 'h1' }] }, html(''), {
    kind: 'browser',
    cases: [
      { click: 'button', field: 'input', value: '   ', result: 'Enter code', preserve: 'h1' },
    ],
  })
  const result = "document.querySelector('output').textContent='Enter code'"
  assert.match(
    warning(store, await tryIt(html(result + ";document.querySelector('h1').remove()"))),
    /Expected/,
  )
  const run = await tryIt(html(result))
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks!.join(' '), /Behavior change/)
  assert.throws(() =>
    ownerFeature({ kind: 'browser', cases: [{ click: 'xpath=//button', result: 'OK' }] }),
  )
})
test('a later owner example cannot stand in for a reproduced bug', async (t) => {
  const html = (answer: string) =>
    `<h1>Join</h1><input><button onclick="document.querySelector('output').textContent=document.querySelector('input').value.trim() ? '${answer}' : 'Enter code'">Go</button><output></output>`
  const { store, tryIt } = example(
    t,
    { kind: 'browser', steps: [{ visible: 'h1' }] },
    html('Unknown'),
    {
      kind: 'browser',
      cases: [
        { click: 'button', field: 'input', value: '   ', result: 'Enter code' },
        { click: 'button', field: 'input', value: '123', result: 'Connected' },
      ],
    },
  )
  const run = await tryIt(html('Connected'))
  assert.match(warning(store, run), /Neighboring examples must already pass/)
})
