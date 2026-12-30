import { chooseExtras, everything, fullWorkflow, warning } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { git, inspect, propose } from '../server/git.ts'
import {
  commandBuilder,
  instructions,
  subscriptionBuilder,
  type Builder,
} from '../server/builder.ts'
import { goalLimit } from '../src/model.ts'
import { decision } from '../server/decision.ts'
import { challenge, parseRefinement, refineRequest } from '../server/objective.ts'
import { fixture } from './trail-fixture.ts'

const goal = 'Fix logging a second hike so both hikes remain visible'
const result = {
  goal,
  assumption: 'Keep both entries in insertion order.',
  questions: [],
}
const signal = new AbortController().signal
const source = readFileSync('examples/browser/index.html', 'utf8')
const broken = source.replace(
  'event.preventDefault()',
  `event.preventDefault()
  if(document.querySelector('input').value==='Second hike') throw Error('second hike failed')`,
)
const demo = [
  { fill: 'form input', value: 'Second hike' },
  { click: 'form button' },
  { test: 1, text: 'Second hike' },
  { test: 1, text: 'Sample entry' },
]
function projectFixture(t: TestContext, crash = false) {
  const { store, repo, p, root } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(repo, 'index.html'), crash ? broken : source)
  writeFileSync(join(repo, 'examples.md'), 'approved-example')
  writeFileSync(join(repo, 'internal.md'), 'do-not-disclose')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Setup')
  const { base, profile } = inspect(repo)
  const settings = { ...profile, runner: p.runner, contextFiles: ['examples.md'] }
  const project = store.configure(p.id, settings, base)
  return { store, repo, project, root, base, settings }
}

test('rehearsal exercises the pinned draft, shares runtime only by consent and restricts file access', async (t) => {
  const { store, repo, project, base, settings } = projectFixture(t)
  const calls: string[] = []
  store.builder.ask = async (prompt) => {
    calls.push(prompt)
    return JSON.stringify(result)
  }
  const report = await store.rehearse(repo, settings, base, signal)
  assert.deepEqual(report.checks, ['desktop', 'mobile'])
  await assert.rejects(
    store.rehearse(repo, { ...settings, visible: ['#nonexistent'] }, base, signal),
    /missing a visible/,
  )
  assert.equal(calls.length, 0)
  const input = {
    goal,
    criteria: '',
    agent: store.agent,
    evidence: 'trace one',
    answers: [],
    interview: false,
    version: project.version,
  }
  await store.refine(project.id, input, signal)
  assert.match(calls[0], /approved-example/)
  assert.doesNotMatch(calls[0], /do-not-disclose|observedApp/)
  assert.match(calls[0], /trace one/)
  const changed = store.configure(
    project.id,
    { ...settings, shareRuntime: true, contextFiles: [] },
    base,
  )
  await assert.rejects(store.refine(project.id, input, signal), /unavailable/)
  await store.refine(project.id, { ...input, version: changed.version }, signal)
  assert.doesNotMatch(calls[1], /approved-example|do-not-disclose/)
  assert.match(calls[1], /mobile after project checks/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  assert.throws(
    () => store.configure(project.id, { ...settings, contextFiles: ['index.html'] }, base),
    /distinct/,
  )
  store.builder.ask = async () => 'do-not-disclose'
  await assert.rejects(
    store.refine(project.id, { ...input, version: changed.version }, signal),
    /Could not read the proposed prompt/,
  )
  assert.equal(store.occupiedSlots, 0)
})

test('an unrelated visual change cannot prove an already-working interaction', async (t) => {
  const { store, project: p } = projectFixture(t)
  const builder: Builder = async () => ({
    'index.html': source + '<style>body{background:#ddeeff}</style>',
  })
  builder.ask = async (prompt) =>
    JSON.stringify(
      prompt.includes('Before implementation')
        ? [{ label: goal, interactive: true, reproduce: true }]
        : demo,
    )
  store.builder = builder
  const run = fullWorkflow(store.start(p.id, goal, ''))
  assert.throws(() => propose(p, run, run.base, { 'examples.md': 'rewrite' }), /Invalid edit/)
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Defect not reproduced/)
})

test('interview, challenge, reproduce an exception, approve, and block a later regression', async (t) => {
  const { store, project: p, root, repo, base, settings } = projectFixture(t, true)
  const longGoal =
    goal +
    '. Prevent data loss. ' +
    'Keep the earlier entry visible. '.repeat(60) +
    'End of objective.'
  const oversized = longGoal + ' More context.'.repeat(900)
  const prompts: string[] = []
  const builder: Builder = async (...args) => {
    prompts.push(instructions(...args))
    return { 'index.html': source }
  }
  builder.ask = async (prompt) => {
    prompts.push(prompt)
    if (prompt.includes('Discuss the project')) {
      const { history } = JSON.parse(prompt.split('\n').at(-1)!)
      return JSON.stringify(
        history.length
          ? { goal: 'Fix crash', reply: 'I updated the task.' }
          : { goal: '', reply: 'The second entry throws an error.' },
      )
    }
    if (prompt.includes('Interview the owner'))
      return JSON.stringify({ ...result, questions: ['Which entry should remain?'] })
    if (prompt.includes('Refine the owner'))
      return JSON.stringify({
        ...result,
        goal: prompt.includes('Keep both hikes') ? longGoal : oversized,
      })
    if (prompt.includes('Independently attempt'))
      return JSON.stringify({
        verdict: 'concern',
        finding: 'Reload untested',
        check: 'Refresh the page',
      })
    return JSON.stringify(
      prompt.includes('Before implementation')
        ? [{ label: goal, interactive: true, reproduce: true }]
        : demo,
    )
  }
  store.builder = builder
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(90000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  await button('Projects').click()
  await button('Edit settings').click()
  await button('Test setup').click()
  await page.getByText('Passed on ' + base.slice(0, 8), { exact: false }).waitFor()
  assert.equal(prompts.length, 0)
  await button('Cancel').click()
  await button('New task').click()
  const modal = page.getByRole('main')
  const approach = modal.getByRole('radiogroup', { name: 'Approach' })
  assert.ok(await approach.getByRole('radio', { name: 'Direct' }).isChecked())
  assert.ok(await approach.getByRole('radio', { name: 'Explore' }).isVisible())
  for (const label of [
    'Solo',
    'Studio',
    'Objective',
    'Standing goal',
    'Split',
    'Advanced options',
    'Pin a check',
    'Project context',
    'Reproduce the bug on the original version',
  ]) {
    assert.equal(await modal.getByText(label, { exact: true }).count(), 0)
  }
  const compose = page.getByLabel('Planning message')
  const description = page.locator('.task-copy')
  assert.equal(await page.getByRole('textbox').count(), 1)
  await compose.fill('Why does the second hike fail?')
  assert.equal(await description.innerText(), 'Why does the second hike fail?')
  assert.ok(await button('Start task').isEnabled())
  assert.equal(prompts.length, 0)
  await compose.press('Enter')
  await page.getByText('The second entry throws an error.').waitFor()
  assert.equal(await description.count(), 0)
  assert.ok(await button('Start task').isDisabled())
  await compose.fill('Fix that crash')
  await page.reload()
  await button('New task').click()
  assert.equal(await compose.inputValue(), 'Fix that crash')
  await button('Send message').click()
  await page.getByText('I updated the task.').waitFor()
  assert.equal(await description.textContent(), 'Fix crash')
  await compose.fill('Actually, wait')
  assert.ok(await button('Start task').isDisabled())
  assert.equal(await description.textContent(), 'Fix crash')
  await button('discard it').click()
  await button('Edit').click()
  assert.ok(await button('Start task').isDisabled())
  await page.getByLabel('Edit task description').fill('Do not save')
  await button('Cancel').click()
  assert.equal(await description.textContent(), 'Fix crash')
  await button('Edit').click()
  await page.getByLabel('Edit task description').fill('Fix crash on submit')
  await button('Save').click()
  assert.equal(await description.textContent(), 'Fix crash on submit')
  assert.match(prompts[1], /The second entry throws an error/)
  assert.match(prompts[1], /approved-example/)
  assert.doesNotMatch(prompts[1], /do-not-disclose/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  await button('Activity').click()
  await button('New task').click()
  assert.equal(await description.textContent(), 'Fix crash on submit')
  await page.getByText('Add evidence').click()
  await page.getByLabel('Reproduction steps, report or log excerpt').fill('local-trace-123')
  await button('More planning options').click()
  await button('Improve prompt').click()
  const proposed = page.getByLabel('Proposed outcome')
  await page.getByText(/Shorten the prompt/).waitFor()
  assert.equal(await proposed.inputValue(), oversized)
  assert.ok(await button('Use prompt').isDisabled())
  await proposed.fill(longGoal)
  assert.ok(await button('Use prompt').isEnabled())
  await button('Keep original').click()
  await button('More planning options').click()
  await button('Interview me').click()
  await page.getByLabel('Which entry should remain?').fill('Keep both hikes')
  await button('Draft prompt').click()
  await button('Use prompt').waitFor()
  assert.ok(await button('Start task').isDisabled())
  assert.match(prompts[4], /Keep both hikes/)
  assert.equal(await description.textContent(), 'Fix crash on submit')
  assert.equal(store.state.runs.length, 0)
  assert.ok(await page.locator('main.task-page').evaluate((el) => el.clientWidth >= el.scrollWidth))
  await button('Use prompt').click()
  assert.equal(await description.textContent(), longGoal)
  assert.equal(await page.getByRole('combobox', { name: 'Effort' }).count(), 0)
  await chooseExtras(page, everything)
  await button('Start task').click()
  await button('Approve').waitFor()
  const run = store.state.runs[0]
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.goal, longGoal)
  assert.equal(git(repo, 'show', '-s', '--format=%B', run.candidate!), longGoal)
  assert.equal(run.challenge?.verdict, 'concern')
  assert.ok(run.delivered && run.delivered >= run.time)
  assert.equal(
    run.checks?.filter((check) => check.includes('Before exception: second hike failed')).length,
    2,
  )
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  assert.match(
    prompts.find((x) => x.includes('Return JSON with an edits array'))!,
    /local-trace-123/,
  )
  assert.doesNotMatch(git(repo, 'show', '-s', '--format=%B', run.candidate!), /local-trace-123/)
  await button('Approve').click()
  await page.getByText(/Reload untested/).waitFor()
  await page.getByLabel(/Save this demo/).check()
  await Promise.all([
    page.waitForResponse('**/api/runs/' + run.id),
    button('Merge locally').click(),
  ])
  await button('Activity').click()
  await page.getByText('Planning conversation').click()
  await page.getByText('Why does the second hike fail?').waitFor()
  await button('New task').click()
  assert.equal(await description.count(), 0)
  assert.equal(await page.getByText('Why does the second hike fail?').count(), 0)
  const nextStore = new Store(root, async () => ({
    'index.html': broken + '<style>body{background:pink}</style>',
  }))
  assert.equal(nextStore.project(p.id).regressions?.[0].source, run.id)
  const regression = nextStore.start(p.id, 'Adjust the page background', '')
  await nextStore.execute(regression)
  assert.match(warning(nextStore, regression), /Saved regression/)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
  assert.deepEqual(nextStore.configure(p.id, settings, run.candidate!, []).regressions, [])
})

test('high effort allows one isolated investigation and returns only approved edits', async (t) => {
  const { root, store, project: p, base } = projectFixture(t)
  const script = join(root, 'helper.mjs')
  writeFileSync(
    script,
    `#!/usr/bin/env node
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {prompt,schema,effort}=JSON.parse(readFileSync(0,'utf8'))
const paths=schema.properties.edits.items.properties.path.enum
const send=(path,content)=>console.log(JSON.stringify({edits:[{path,content}]}))
assert(!prompt.includes('do-not-disclose'))
if(paths.includes('@investigate')){
  assert.equal(effort,'high')
  send('@investigate','Where is submission handled?')
}else if(paths[0]==='verification.json'){
  assert.deepEqual(paths,['verification.json'])
  assert(prompt.includes('approved-example'))
  send('verification.json','See the form handler.')
}else{
  assert.deepEqual(paths,['index.html'])
  assert.equal(effort,'high')
  assert(prompt.includes('See the form handler.'))
  send('index.html','<h1>Done</h1>')
}`,
    { mode: 0o700 },
  )
  const run = store.start(p.id, goal, '', undefined, undefined, { effort: 'high' })
  const result = await commandBuilder(script)(p, run, base, signal)
  assert.deepEqual(result, { 'index.html': '<h1>Done</h1>' })
  assert.equal(run.investigated, true)
})

test('refinement tolerates formatting from command adapters, validates fields and keeps provider data private', () => {
  const draft = { ...result, questions: ['Which platform?'] }
  const json = JSON.stringify(draft)
  assert.deepEqual(parseRefinement('```json\n' + json + '\n```', true), draft)
  assert.deepEqual(parseRefinement(JSON.stringify(json), false), result)
  assert.throws(
    () => parseRefinement(JSON.stringify({ ...draft, assumption: 3 }), true),
    /assumption is missing or invalid/,
  )
  for (const size of [1201, goalLimit, goalLimit + 1, 20_000]) {
    const goal = 'x'.repeat(size)
    assert.equal(parseRefinement(JSON.stringify({ ...draft, goal }), true).goal, goal)
    const request = { goal, criteria: '', version: 'v1' }
    assert.equal(
      refineRequest.safeParse({
        ...request,
        agent: 'Codex',
        interview: false,
        answers: [],
        evidence: '',
      }).success,
      size <= goalLimit,
    )
    assert.equal(
      decision.safeParse({ action: 'retry', edit: { goal, criteria: '' } }).success,
      size <= goalLimit,
    )
  }
  for (const raw of [
    'private-reply',
    JSON.stringify({ ...draft, 'private-reply': true }),
    JSON.stringify({ ...draft, questions: [{ question: 'private-reply' }] }),
  ]) {
    assert.throws(
      () => parseRefinement(raw, true),
      (error: Error) =>
        !error.message.includes('private-reply') && error.message.includes('original is unchanged'),
    )
  }
})

test('Claude and Codex enforce objective and challenge fields directly, keeping edits separate', async (t) => {
  const { root, store, project: p } = projectFixture(t)
  const prior = process.env.PATH
  process.env.PATH = root + ':' + prior
  t.after(() => {
    process.env.PATH = prior
  })
  const preview = await store.previewApp(p.id, p.version!, store.agent, signal)
  const expected = store.screenshots.get(preview.id, p, store.agent)
  const inspection = {
    verdict: 'clear',
    finding: 'No counterexample found.',
    check: 'Check another hike.',
  }
  for (const agent of ['Claude Code', 'Codex'] as const) {
    const claude = agent === 'Claude Code'
    writeFileSync(
      join(root, claude ? 'claude' : 'codex'),
      `#!/usr/bin/env node
const fs=require('node:fs'),assert=require('node:assert/strict')
const args=process.argv.slice(2)
if(args.includes('status')){
  if(${claude}) console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}))
  else console.log('Logged in using ChatGPT')
  process.exit(0)
}
const input=fs.readFileSync(0,'utf8')
const prompt=${claude}?JSON.parse(input).message.content[0].text:input
const schema=JSON.parse(${claude}?args[args.indexOf('--json-schema')+1]:fs.readFileSync(args[args.indexOf('--output-schema')+1],'utf8'))
const reviewing=prompt.includes('Independently attempt')
const png=${claude}?JSON.parse(input).message.content[1]?.source.data:args.includes('--image')?fs.readFileSync(args[args.indexOf('--image')+1]).toString('base64'):undefined
if(reviewing)assert.equal(png,undefined)
else {
  assert.match(prompt,/original desktop and mobile/)
  assert(fs.existsSync('.git'))
  assert(args.includes(${claude}?'--dangerously-skip-permissions':'--dangerously-bypass-approvals-and-sandbox'))
  fs.writeFileSync('scratch-local.txt','discard')
  assert.match(png,/^iVBOR/)
  assert.equal(png.length,${expected.length})
}
const result=reviewing?${JSON.stringify(inspection)}:${JSON.stringify(result)}
assert(!prompt.includes('verification.json'))
assert.equal(schema.additionalProperties,false)
assert.deepEqual(schema.required.sort(),Object.keys(result).sort())
assert.deepEqual(Object.keys(schema.properties).sort(),Object.keys(result).sort())
if(!reviewing) {
  assert.equal(schema.properties.questions.items.type,'string')
  assert.equal(schema.properties.effort,undefined)
  assert.equal(schema.properties.defect,undefined)
}
if(${claude})console.log(JSON.stringify({type:'result',structured_output:result}))
else fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify(result))
`,
      { mode: 0o700 },
    )
    store.builder = subscriptionBuilder(agent)
    const { base, ...draft } = await store.refine(
      p.id,
      {
        goal,
        criteria: '',
        agent: store.agent,
        evidence: '',
        answers: [],
        interview: true,
        screenshot: preview.id,
        version: p.version,
      },
      signal,
    )
    assert.equal(base, git(p.path, 'rev-parse', 'HEAD'))
    assert.deepEqual(draft, result)
    assert.deepEqual(
      await challenge({ goal } as import('../src/model.ts').Run, store.builder.ask!, signal),
      inspection,
    )
    assert.equal(store.state.runs.length, 0)
  }
})
