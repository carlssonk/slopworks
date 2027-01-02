import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../server/git.ts'
import { commandResult } from '../server/workspace.ts'
import { Store } from '../server/store.ts'
import { busy, type Run, type Runner } from '../src/model.ts'
import { type OwnerProof, ownerFeature } from '../server/proof.ts'
import { demonstrate } from '../server/providers/demo.ts'
import { chromium } from 'playwright'

import { fixtureBranch } from '../server/examples.ts'
import { setTimeout as sleep } from 'node:timers/promises'

function warning(store: Store, run: Run) {
  assert.equal(run.status, 'review', run.error)
  assert.throws(() => store.decide(run.id, { action: 'approve', saveCheck: true }), /did not pass/)
  const row = run.verification!.observations.find((row) => row.label === 'Slopworks checks')!
  const text = row.before?.detail ?? row.after!.detail!
  store.decide(run.id, { action: 'reject' })
  return text
}
function example(t: TestContext, runner: Runner, source: string, proof: OwnerProof) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-guard-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'repo')
  git(root, 'init', '-b', 'main', 'repo')
  const entry = runner.kind === 'cli' ? 'report.mjs' : 'index.html'
  writeFileSync(join(path, entry), source)
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Local', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const store = new Store(root)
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
    const head = fixtureBranch(path, entry, body, 'External change')
    const run = store.submit({
      project: p.id,
      head,
      proof: useProof
        ? proof.kind === 'browser'
          ? { ...proof, reproduce: true }
          : proof
        : undefined,
    })
    const until = Date.now() + 60000
    while (busy(run) && Date.now() < until) await sleep(50)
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
  store.decide(run.id, { action: 'approve', saveCheck: true })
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
  assert.ok(run.checks?.includes('Before · startup exception “bad theme” on both screens'))
  assert.ok(run.checks?.includes('After · loaded “Ready” with no exception on both screens'))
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
  assert.match(run.checks!.join(' '), /Other player .*preserved on both commits/)
})
test('owner-pinned browser interactions flag a broken neighbor', async (t) => {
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
