import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { subscriptionBuilder, type Builder } from '../server/builder.ts'
import { git, inspect } from '../server/git.ts'
import { nativeInstructions } from '../server/native.ts'
import { Store } from '../server/store.ts'
import { checksFailed, concerns } from '../src/verification.ts'
import type { Contract } from '../src/model.ts'
import { harness } from './cloud-harness.ts'

const limits =
  'Leave the finished changes in this checkout. Do not push, publish or deploy. Only text files can be collected, up to 100 changed files.'

function repository(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'clean-default-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text)
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  return { dir, repo }
}

function fixture(t: TestContext, change = '<h1>After</h1>', profile: Partial<Contract> = {}) {
  const { dir, repo } = repository(t, { 'index.html': '<h1>Before</h1>' })
  const prompts: string[] = []
  const questions: string[] = []
  const builder: Builder = async (p, run) => {
    prompts.push(nativeInstructions(p, run))
    return { 'index.html': change }
  }
  builder.native = true
  builder.ask = async (prompt) => {
    questions.push(prompt)
    throw Error('Unexpected planning call')
  }
  const store = new Store(join(dir, 'state'), builder)
  const found = inspect(repo)
  const p = store.add(repo, { ...found.profile, ...profile }, found.base)
  return { store, p, repo, prompts, questions, builder }
}
const browser = (steps: object[]) =>
  ({ runner: { kind: 'browser', steps }, visible: [] }) as Partial<Contract>

test('a normal task sends the prompt unchanged and makes one provider call', async (t) => {
  const { store, p, prompts, questions } = fixture(t, undefined, browser([{ visible: 'h1' }]))
  p.wildcard = { goals: ['Hidden goal'], principles: ['Hidden principle'] }
  store.state.preferences = {
    [p.id]: { version: 1, rules: [{ id: '1', text: 'Hidden preference' }] },
  }
  const goal = 'Rename the heading.\n\n- Keep "quotes" & spacing'
  const run = store.start(p.id, goal, '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(prompts, [goal + '\n\n' + limits])
  assert.deepEqual(questions, [])
  assert.deepEqual(run.layers, [])
  assert.equal(run.effort, undefined)
  assert.equal(run.autoEffort, undefined)
  assert.equal(run.challenge, undefined)
  assert.equal(run.verification?.media, 'recording')
  assert.deepEqual(concerns(run.verification!), [])
})

test('sensitive wording does not silently raise effort', async (t) => {
  const { store, p, questions } = fixture(t)
  const run = store.start(p.id, 'Update the billing and authentication copy', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.effort, undefined)
  assert.deepEqual(questions, [])
})

test('a failed check keeps the change reviewable and approvable with a warning', async (t) => {
  const { store, p, repo } = fixture(t, '<h2>After</h2>', browser([{ visible: 'h1' }]))
  const run = store.start(p.id, 'Use a smaller heading', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(checksFailed(run.verification), true)
  assert.equal(run.verification?.media, 'none')
  assert.ok(concerns(run.verification!).length)
  assert.throws(
    () => store.decide(run.id, 'approve', '', undefined, undefined, undefined, true),
    /did not pass/,
  )
  store.decide(run.id, 'approve', '')
  assert.equal(run.status, 'approved')
  assert.equal(readFileSync(join(repo, 'index.html'), 'utf8'), '<h2>After</h2>')
})

test('a broken original is reported separately from the change', async (t) => {
  const { store, p } = fixture(t, '<h2>Fixed</h2>', browser([{ visible: 'h2' }]))
  const run = store.start(p.id, 'Add the missing heading', '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  const row = run.verification!.observations.find((item) => item.label === 'Slopworks checks')!
  assert.equal(row.before?.status, 'failed')
  assert.equal(row.after?.status, 'unavailable')
})

test('feedback continues from the reviewed change', async (t) => {
  const { store, p, prompts, builder } = fixture(t)
  const first = store.start(p.id, 'Rename the heading', '')
  await store.execute(first)
  let content = '<h1>Again</h1>'
  store.builder = Object.assign(
    (async (...args) => {
      await builder(...args)
      return { 'index.html': content }
    }) as Builder,
    { native: true, ask: builder.ask },
  )
  const next = store.start(p.id, first.goal, '', first.id, 'Say Again instead')
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(first.status, 'revised')
  assert.equal(
    prompts[1],
    'Original request:\nRename the heading\n\nThe changes made so far are in this checkout. Now address this feedback:\nSay Again instead\n\n' +
      limits,
  )
})

test('each extra adds only its own instructions', async (t) => {
  const { store, p, prompts } = fixture(t, undefined, browser([]))
  p.wildcard = { goals: ['Chosen goal'], principles: [] }
  const guided = store.start(p.id, 'Rename it', '', undefined, undefined, { layers: ['guidance'] })
  await store.execute(guided)
  assert.match(prompts[0], /^Rename it\n\n/)
  assert.match(prompts[0], /Chosen goal/)
  assert.doesNotMatch(prompts[0], /slopworks-before/)
  store.decide(guided.id, 'reject', 'Trying another')
  const captured = store.start(p.id, 'Rename it', '', undefined, undefined, {
    layers: ['captures'],
  })
  await store.execute(captured)
  assert.match(prompts[1], /slopworks-before/)
  assert.doesNotMatch(prompts[1], /Chosen goal/)
  const repaired = store.start(p.id, 'Rename it', '', undefined, undefined, { layers: ['repair'] })
  assert.deepEqual(repaired.layers, ['criteria', 'repair'])
  // A scene that needs manual review can be captured with a script.
  const manual = [{ label: 'Inspect the scene', interactive: false, manual: true as const }]
  const scene = /slopworks-scene\.js/
  assert.match(nativeInstructions(p, { ...captured, requirements: manual }), scene)
  assert.doesNotMatch(nativeInstructions(p, { ...repaired, requirements: manual }), scene)
})

for (const agent of ['Codex', 'Claude Code'] as const)
  test(agent + ' runs without a response format and keeps its closing message', async (t) => {
    const { dir, repo } = repository(t, { 'index.html': '<h1>Before</h1>' })
    const path = process.env.PATH
    process.env.PATH = dir + ':' + path
    t.after(() => {
      process.env.PATH = path
    })
    writeFileSync(
      join(dir, agent === 'Codex' ? 'codex' : 'claude'),
      `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2),claude=${agent !== 'Codex'}
if(args.includes('status')){
 console.log(claude?JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}):'Logged in using ChatGPT')
 process.exit()
}
if(args.some(a=>['--json-schema','--output-schema','--effort','--setting-sources','--ignore-user-config'].includes(a)))process.exit(3)
const input=fs.readFileSync(0,'utf8')
if(input.includes('Rename'))fs.writeFileSync('index.html','<h1>After</h1>')
const text=input.includes('Rename')?'Renamed it.\\nNothing else changed.':'It is a heading.'
if(claude)console.log(JSON.stringify({type:'result',is_error:false,result:text}))
else fs.writeFileSync(args[args.indexOf('-o')+1],text)
`,
      { mode: 0o700 },
    )
    const store = new Store(join(dir, 'state'), subscriptionBuilder(agent))
    const p = store.add(repo)
    const run = store.start(p.id, 'Rename the heading', '')
    await store.execute(run)
    assert.equal(run.status, 'review', run.error)
    assert.deepEqual(run.builderReport, {
      commands: [],
      observation: 'Renamed it.\nNothing else changed.',
    })
    const question = store.start(p.id, 'What is this page?', '')
    await store.execute(question)
    assert.equal(question.status, 'answered', question.error)
    assert.equal(question.answer, 'It is a heading.')
    assert.equal(question.error, undefined)
  })

test('hosted and local tasks send the same plain prompt and deliver a failed check', async (t) => {
  const h = await harness(false, false, true)
  t.after(h.close)
  const prompts: string[] = []
  const builder: Builder = async (p, run) => {
    prompts.push(nativeInstructions(p, run))
    run.builderReport = { commands: [], observation: 'Done.' }
    return { 'index.html': '<p>No heading</p>' }
  }
  builder.native = true
  builder.ask = async () => {
    throw Error('Unexpected planning call')
  }
  const { base, profile } = inspect(realpathSync(h.repo))
  profile.runner = { kind: 'browser', steps: [{ visible: 'h1' }] }
  profile.visible = []
  const store = new Store(join(dirname(h.repo), 'local'), builder)
  const p = store.add(realpathSync(h.repo), profile, base)
  const local = store.start(p.id, 'Remove the heading', '')
  await store.execute(local)
  assert.equal(local.status, 'review', local.error)

  const q = await h.api('projects', { path: 'test/trails', profile, base })
  const { id } = await h.api('runs', { project: q.id, goal: 'Remove the heading' })
  await h.work(undefined, builder)
  const hosted = (await h.api('state')).runs.find((run: { id: string }) => run.id === id)
  assert.equal(hosted.status, 'review', hosted.error)
  assert.equal(prompts.length, 2)
  assert.equal(prompts[0], prompts[1])
  assert.deepEqual(hosted.layers, [])
  assert.deepEqual(hosted.checks, local.checks)
  assert.equal(checksFailed(hosted.verification), true)
  assert.equal(hosted.verification.media, 'none')
})

test('a detected command that needs arguments is not reported as a failure', async (t) => {
  const source = (text: string) =>
    "import {readFileSync} from 'node:fs'\nconsole.log(" +
    text +
    ", readFileSync(process.argv[2], 'utf8'))\n"
  const { dir, repo } = repository(t, { 'cli.mjs': source("'Before'") })
  let change = source("'After'")
  const store = new Store(join(dir, 'state'), async () => ({ 'cli.mjs': change }))
  const p = store.add(repo)
  assert.deepEqual(p.runner?.kind === 'cli' && p.runner.command, ['node', 'cli.mjs'])
  const invocation = async () => {
    const run = store.start(p.id, 'Change the label', '')
    await store.execute(run)
    assert.equal(run.status, 'review', run.error)
    const row = run.verification!.observations.find((o) => o.label.startsWith('Invocation'))!
    const issues = concerns(run.verification!)
    store.decide(run.id, 'reject', 'Next case')
    return { row, issues }
  }
  const { row, issues } = await invocation()
  assert.equal(row.after?.value, 'Not used as a check')
  assert.equal(row.after?.exit, 1)
  assert.deepEqual(issues, [])
  // A different failure, or a command the owner wrote, is still reported.
  change = 'process.exit(7)'
  assert.equal((await invocation()).issues.length, 1)
  change = source("'After'")
  p.runner = { kind: 'cli', command: ['node', 'cli.mjs', 'missing.txt'] }
  assert.equal((await invocation()).issues.length, 1)
})
