import { planned, fullWorkflow } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git, inspect } from '../server/git.ts'
import { commandBuilder, implementFiles, receiveNative, type Builder } from '../server/builder.ts'
import { concerns, finding } from '../src/verification.ts'
import { evidence } from '../cloud/protocol.ts'
import { verification, proposalFile } from '../server/evidence-schema.ts'

function project(t: TestContext, files: Record<string, string>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'universal-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'repo')
  mkdirSync(path)
  for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text)
  git(path, 'init', '-b', 'main')
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  return { root, ...inspect(path) }
}

test('a project without a runnable entry can review and approve just the pinned diff', async (t) => {
  const { root, path, base } = project(t, { 'main.rs': 'fn main() {}' })
  const store = new Store(join(root, 'state'), async () => ({
    'main.rs': 'fn main() { /* changed */ }',
  }))
  const p = store.add(path)
  assert.deepEqual(p.runner, { kind: 'cli', command: [] })
  const run = store.start(p.id, 'Document entry point', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(evidence(run), [])
  assert.deepEqual(run.verification?.observations, [])
  assert.equal(git(path, 'rev-parse', 'HEAD'), base)
  store.decide(run.id, 'approve', '')
  assert.equal(git(path, 'rev-parse', 'HEAD'), run.candidate)
})

test('agent checks run in fresh snapshots, expose claims and new failures, and never enter the patch', async (t) => {
  const { root, path, base, profile } = project(t, { 'unit.test.js': 'console.log("original")' })
  const command = [
    'node',
    '-e',
    "const fs=require('node:fs'); if(fs.existsSync('scratch')||process.env.USER)process.exit(3);fs.writeFileSync('scratch','agent');console.log('agent result')",
  ]
  const script = join(root, 'adapter.mjs')
  const response = {
    edits: [
      { path: 'unit.test.js', content: "console.log('changed');process.exit(7)" },
      { path: '@verification', content: JSON.stringify({ claim: 'Everything works', command }) },
    ],
  }
  writeFileSync(
    script,
    '#!/usr/bin/env node\nimport {readFileSync} from "node:fs";const req=JSON.parse(readFileSync(0,"utf8"));if(!req.schema.properties.edits.items.properties.path.enum.includes("@verification")) process.exit(1); console.log(' +
      JSON.stringify(JSON.stringify(response)) +
      ')',
    { mode: 0o700 },
  )
  const store = new Store(join(root, 'state'), commandBuilder(script))
  const p = store.add(
    path,
    {
      ...profile,
      agentChecks: true,
      runner: {
        kind: 'cli',
        command: [],
        setup: ['node', '-e', "require('node:fs').writeFileSync('scratch','setup')"],
        check: ['node', 'unit.test.js'],
      },
    },
    base,
  )
  const run = store.start(p.id, 'Update tests', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  const report = verification.parse(run.verification)
  assert.deepEqual(report.tests, ['Modified · unit.test.js'])
  assert.equal(run.proposal?.claim, 'Everything works')
  const row = report.observations.find((r) => r.source === 'Agent')!
  assert.equal(row.before, undefined)
  assert.equal(row.after?.exit, 0)
  assert.equal(row.after?.detail, 'agent result')
  assert.deepEqual(concerns(report).map(finding), ['New failure'])
  assert.equal(concerns(report)[0].after?.exit, 7)
  assert.ok(!existsSync(join(path, 'scratch')))
  assert.equal(git(path, 'rev-parse', 'HEAD'), base)
  assert.equal(git(path, 'diff', '--name-only', base, run.candidate!), 'unit.test.js')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(5000)
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/media/')) requests.push(req.url())
  })
  await page.goto('http://127.0.0.1:' + port)
  await page.locator('.code-comparison').waitFor()
  await page.getByRole('button', { name: /Review evidence.*1 new failure/ }).click()
  await page.getByText('Everything works', { exact: true }).waitFor()
  await page.getByText('Modified · unit.test.js').waitFor()
  assert.equal(
    await page.locator('.details').evaluate((el) => el.clientWidth >= el.scrollWidth),
    true,
  )
  await page.getByRole('button', { name: 'Close panel' }).click()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.getByText('Review before approving').waitFor()
  assert.deepEqual(requests, [])
})

test('a manual visual task can reach its scene on both commits without a feature planner or pixel difference', async (t) => {
  const html =
    '<button onclick="this.textContent=\'Started\'">Start</button><script>void 0</script>'
  const { root, path } = project(t, { 'index.html': html })
  const calls: string[] = []
  const builder: Builder = async () => {
    calls.push('build')
    return { 'index.html': html + '<!-- change -->' }
  }
  builder.ask = async () => {
    calls.push('plan')
    return JSON.stringify([
      {
        label: 'Inspect the scene',
        interactive: false,
        manual: true,
        navigation: [{ click: 'button' }, { text: 'Started' }],
      },
    ])
  }
  const store = new Store(join(root, 'state'), builder)
  const p = store.add(path)
  const run = store.start(p.id, 'Polish the opening scene', '', undefined, undefined, {
    layers: planned,
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(calls, ['plan', 'build'])
  assert.equal(run.verification?.manual, 'Inspect the scene')
  assert.equal(run.verification?.media, 'recording')
  assert.ok(run.verification?.observations.some((o) => o.after?.value === 'Identical'))
  assert.equal(run.feature, undefined)
  assert.deepEqual(p.runner, { kind: 'browser', steps: [] })
  assert.equal(evidence(run).length, 8)
})

test('a missing video encoder leaves paired screenshots and an explicit coverage gap', async (t) => {
  const { root, path } = project(t, { 'index.html': '<script>void 0</script><h1>Before</h1>' })
  const store = new Store(join(root, 'state'), async () => ({
    'index.html': '<script>void 0</script><h1>After</h1>',
  }))
  const p = store.add(path)
  const launch = chromium.launch.bind(chromium)
  t.mock.method(chromium, 'launch', async (...args: Parameters<typeof launch>) => {
    const browser = await launch(...args)
    const context = browser.newContext.bind(browser)
    t.mock.method(browser, 'newContext', async (...params: Parameters<typeof context>) => {
      if (params[0]?.recordVideo) throw Error('Missing encoder')
      return context(...params)
    })
    return browser
  })
  const run = store.start(p.id, 'Adjust heading', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.verification?.media, 'stills')
  assert.ok(concerns(run.verification!).some((r) => r.before?.detail === 'Missing encoder'))
  assert.equal(evidence(run).length, 4)
  assert.ok(
    evidence(run).every((f) => f.endsWith('.png') && existsSync(join(store.dir, run.id, f))),
  )
})

test('an optional comparison distinguishes existing failures from new failures', async (t) => {
  const { root, path, base, profile } = project(t, { 'app.js': 'process.exit(2)' })
  const builder: Builder = async (_p, run) => {
    run.proposal = { claim: 'Check exit', command: ['node', 'app.js'], compare: true }
    return { 'app.js': 'process.exit(0)' }
  }
  const store = new Store(join(root, 'state'), builder)
  const p = store.add(
    path,
    {
      ...profile,
      agentChecks: true,
      runner: { kind: 'cli', command: [], check: ['node', '-e', 'process.exit(8)'] },
    },
    base,
  )
  const run = store.start(p.id, 'Repair app', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  const rows = run.verification!.observations
  assert.equal(finding(rows.find((r) => r.source === 'Agent')!), 'Now passing')
  assert.deepEqual(concerns(run.verification!).map(finding), ['Failed on both'])
})

test('unreachable proposed navigation stops before the implementation call or any candidate ref', async (t) => {
  const { root, path } = project(t, {
    'index.html': '<button>Start</button><script>void 0</script>',
  })
  let builds = 0
  const builder: Builder = async () => {
    builds++
    return { 'index.html': '<h1>After</h1>' }
  }
  builder.ask = async () =>
    JSON.stringify([
      {
        label: 'Inspect the scene',
        interactive: false,
        manual: true,
        navigation: [{ visible: '#unknown-scene' }],
      },
    ])
  const store = new Store(join(root, 'state'), builder)
  const p = store.add(path)
  const run = fullWorkflow(store.start(p.id, 'Adjust the opening scene', ''))
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Baseline check failed before implementation.*desktop step 1 failed/)
  assert.equal(builds, 0)
  assert.equal(git(path, 'for-each-ref', 'refs/slopworks/'), '')
})

test('a commandless project rejects a required terminal result before implementation', async (t) => {
  const { root, path } = project(t, { 'main.rs': 'fn main() {}' })
  let builds = 0
  const store = new Store(join(root, 'state'), async () => {
    builds++
    return { 'main.rs': 'fn main(){println!("ready")}' }
  })
  const p = store.add(path)
  const run = store.start(p.id, 'Update output', 'ready')
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /required output needs a terminal command/)
  assert.equal(builds, 0)
})

test('invalid optional agent checks are skipped without losing edits or running commands', async (t) => {
  const { root, path, base, profile } = project(t, { 'main.rs': 'fn main() {}' })
  const invalid = { claim: 'Check', command: ['node', '--version'], unexpected: true }
  assert.equal(proposalFile('{'), null)
  assert.equal(proposalFile(JSON.stringify(invalid)), null)
  for (const kind of ['file', 'native']) {
    const store = new Store(join(root, kind), async (...args) => {
      const edits = { 'main.rs': 'fn main() { /* changed */ }' }
      if (kind === 'file')
        return implementFiles(
          args,
          async () => ({ ...edits, '@verification': '{' }),
          async () => {
            throw Error('unexpected investigation')
          },
        )
      receiveNative(args[0], args[1], {
        report: { commands: ['test'], observation: 'Changed' },
        proposal: invalid,
      })
      return edits
    })
    const p = store.add(path, { ...profile, agentChecks: true }, base)
    const run = store.start(p.id, 'Update code', '')
    await store.execute(run)
    assert.equal(run.status, 'review', run.error)
    assert.equal(run.proposal, undefined)
    assert.equal(
      run.verification?.observations.find((o) => o.source === 'Agent')?.after?.status,
      'skipped',
    )
    assert.equal(git(path, 'diff', '--name-only', base, run.candidate!), 'main.rs')
  }
})

test('repeating a local submission after restart returns the existing review', async (t) => {
  const { root, path } = project(t, { 'main.rs': 'fn main() {}' })
  const store = new Store(join(root, 'state'), async () => ({
    'main.rs': 'fn main(){ /* changed */ }',
  }))
  const p = store.add(path)
  const submissionId = crypto.randomUUID()
  const run = store.start(p.id, 'Update code', '', undefined, undefined, { submissionId })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  const reopened = new Store(store.dir, store.builder)
  const response = await api(reopened, 4317).request('/api/runs', {
    method: 'POST',
    headers: {
      Host: 'localhost:4317',
      Origin: 'http://localhost:4317',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ project: p.id, goal: run.goal, submissionId }),
  })
  assert.equal(response.status, 202)
  assert.deepEqual(await response.json(), { id: run.id })
  assert.equal(reopened.state.runs.length, 1)
})
