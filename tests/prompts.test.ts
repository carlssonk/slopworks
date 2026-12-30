import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { git, inspect } from '../server/git.ts'
import { sentPrompts } from '../server/prompts.ts'
import { Store } from '../server/store.ts'
import type { Layer } from '../src/layers.ts'

// A stand-in for Claude Code that logs exactly what arrives on stdin.
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'prompts-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.PATH = dir + ':' + path
  const log = join(dir, 'calls.jsonl')
  appendFileSync(log, '')
  writeFileSync(
    join(dir, 'claude'),
    `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2)
if(args.includes('status')){console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}));process.exit()}
if(args.includes('--resume')&&fs.existsSync(${JSON.stringify(join(dir, 'forgotten'))})){console.error('No conversation found with session ID: x');process.exit(1)}
const prompt=JSON.parse(fs.readFileSync(0,'utf8')).message.content[0].text
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(prompt)+'\\n')
const session_id=require('node:crypto').randomUUID()
if(args.includes('--json-schema')){
 const structured_output=prompt.includes('Independently attempt')?{verdict:'clear',finding:'Fine',check:'Look'}:{reply:'Sure.',goal:'Rename the heading'}
 console.log(JSON.stringify({type:'result',session_id,structured_output}))
}else{fs.writeFileSync('index.html','<h1>'+session_id+'</h1>');console.log(JSON.stringify({type:'result',session_id,result:'Done.'}))}
`,
    { mode: 0o700 },
  )
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  writeFileSync(join(repo, 'index.html'), '<h1>Before</h1>')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const store = new Store(join(dir, 'state'))
  store.state.localAgent = 'Claude Code'
  const profile = {
    ...inspect(repo).profile,
    instructions: 'Use British English.',
    wildcard: { goals: ['Load quickly'], principles: [] },
  }
  const p = store.add(repo, profile, git(repo, 'rev-parse', 'HEAD'))
  const calls = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as string)
  return { dir, store, p, calls }
}

test('the previewed prompt is the one the agent receives and the one recorded', async (t) => {
  const { dir, store, p, calls } = fixture(t)
  const chat = (await store.refine(
    p.id,
    {
      message: 'Rename it',
      goal: '',
      version: p.version ?? p.id,
      agent: 'Claude Code',
      evidence: '',
      answers: [],
      criteria: '',
      interview: false,
    },
    new AbortController().signal,
  )) as { conversation: string }
  const cases: { layers: Layer[]; evidence?: string; conversation?: string }[] = [
    { layers: [], evidence: 'A private log' },
    { layers: ['guidance', 'challenge'] },
    { layers: [], conversation: chat.conversation },
  ]
  for (const options of cases) {
    const before = calls().length
    const runs = store.state.runs.length
    const saved = readFileSync(store.file, 'utf8')
    const preview = store.prompt({ project: p.id, goal: 'Rename the heading', ...options })
    assert.equal(calls().length, before)
    assert.equal(store.state.runs.length, runs)
    assert.equal(readFileSync(store.file, 'utf8'), saved)
    assert.equal(preview.continued, !!options.conversation)
    assert.equal(preview.prompt.includes('Load quickly'), options.layers.includes('guidance'))

    const run = store.start(p.id, 'Rename the heading', '', undefined, undefined, options)
    await store.execute(run)
    assert.equal(run.status, 'review', run.error)
    const sent = sentPrompts(store.dir, run)
    assert.equal(preview.prompt, sent[0].prompt)
    assert.deepEqual(
      sent.map((item) => item.prompt),
      calls().slice(before),
    )
    assert.equal(!!sent[0].continued, preview.continued)
    assert.deepEqual(
      sent.map((item) => item.label),
      options.layers.length ? ['Build', 'Independent challenge'] : ['Build'],
    )
    assert.equal(statSync(join(store.dir, 'prompts', run.id + '.json')).mode & 0o777, 0o600)
    store.decide(run.id, 'reject', 'Next case')
  }

  // A message for a conversation the CLI has lost never reached the agent.
  const first = store.start(p.id, 'Rename the heading', '')
  await store.execute(first)
  writeFileSync(join(dir, 'forgotten'), '')
  const next = store.start(p.id, first.goal, '', first.id, 'Shorter')
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  const sent = sentPrompts(store.dir, next)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].continued, undefined)
  assert.equal(sent[0].prompt, calls().at(-1))
  assert.throws(() => store.prompt({ project: p.id, goal: '' }))
  assert.ok(!JSON.stringify(store.state).includes('Leave the finished changes'))
})

test('the owner can keep extras for a project and read the prompts', async (t) => {
  const { store, p, calls } = fixture(t)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } })
  page.setDefaultTimeout(20000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  const open = async () => {
    await button('New task').click()
    await page.getByLabel('Planning message').fill('Rename the heading')
  }
  await open()
  await page.getByText('Extras · None').click()
  await page.getByLabel('Project guidance').check()
  await button('Use these for new tasks').click()
  await page.getByText('New tasks in this project start with these.').waitFor()
  assert.deepEqual(store.project(p.id).extras, ['guidance'])

  // Editing the project keeps the choice. A new form starts with it.
  store.configure(p.id, { ...inspect(p.path).profile }, git(p.path, 'rev-parse', 'HEAD'))
  assert.deepEqual(store.project(p.id).extras, ['guidance'])
  await page.reload()
  await open()
  await page.getByText('Extras · Project guidance').click()
  await page.getByText('Exact prompt', { exact: true }).click()
  await button('Show prompt').click()
  const shown = page.locator('.prompt-text')
  await shown.waitFor()
  const text = await shown.textContent()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })
  // The preview never outlives the form it describes.
  await page.getByLabel('Project guidance').uncheck()
  await shown.waitFor({ state: 'detached' })
  await page.getByLabel('Project guidance').check()
  assert.equal(calls().length, 0)
  await button('Start task').click()
  await button('Approve').waitFor()
  assert.deepEqual(store.state.runs[0].layers, ['guidance'])
  assert.equal(calls()[0], text)
  await button('Activity').click()
  await page.getByText('Exact prompts').click()
  assert.equal(await page.locator('.prompt-text').textContent(), text)

  store.decide(store.state.runs[0].id, 'reject', 'Done')
  await open()
  await page.getByText('Extras · Project guidance').click()
  await page.getByLabel('Project guidance').uncheck()
  await button('Start new tasks without extras').click()
  for (let i = 0; i < 100 && store.project(p.id).extras; i++) await page.waitForTimeout(50)
  assert.equal(store.project(p.id).extras, undefined)
})
