import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'

const answer = {
  verdict: 'concern',
  finding: 'The heading can disappear against snow.',
  check: 'Check title contrast on a bright display.',
}
const signal = new AbortController().signal
async function review(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'slopworks-opinion-'))
  const prev = process.env.PATH
  t.after(() => {
    process.env.PATH = prev
    rmSync(root, { recursive: true, force: true })
  })
  const store = new Store(root)
  await store.sample()
  const run = store.state.runs[0]
  assert.equal(run.status, 'review', run.error)
  run.provider = 'Claude Code'
  store.state.localAgent = 'Claude Code'
  run.evidence = 'report-private'
  run.challenge = { verdict: 'clear', finding: 'previous-verdict', check: 'First check' }
  store.save()
  const record = join(root, 'request.json')
  const mode = join(root, 'mode')
  const change = (value: string) => writeFileSync(mode, value)
  change('ok')
  for (const name of ['claude', 'codex']) {
    writeFileSync(
      join(root, name),
      `#!/usr/bin/env node
const fs=require('node:fs')
const args=process.argv.slice(2)
const claude=${name === 'claude'}
const mode=fs.readFileSync(${JSON.stringify(mode)},'utf8')
if(args.includes('status')){
 if(mode==='signed-out')process.exit(1)
 console.log(claude?JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}):'Logged in using ChatGPT')
 process.exit(0)
}
const input=fs.readFileSync(0,'utf8')
const prompt=claude?JSON.parse(input).message.content[0].text:input
const image=claude?JSON.parse(input).message.content[1]?.source.data:args.includes('--image')?fs.readFileSync(args[args.indexOf('--image')+1]).toString('base64'):undefined
fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({name:${JSON.stringify(name)},prompt,png:image?.slice(0,12),effort:args[args.indexOf('--effort')+1]}))
function reply(){
 const result=${JSON.stringify(answer)}
 if(image)result.code='00000'
 if(claude) console.log(JSON.stringify({type:'result',structured_output:result}))
 else fs.writeFileSync('result.json',JSON.stringify(result))
}
if(mode==='wait')setTimeout(reply,1500)
else reply()
`,
      { mode: 0o700 },
    )
  }
  process.env.PATH = root + ':' + prev
  const p = store.project(run.project)
  const input = { agent: 'Codex' as const, candidate: run.candidate!, screenshots: false }
  const read = () => JSON.parse(readFileSync(record, 'utf8'))
  return { store, run, p, root, record, read, change, input }
}

test('Checks gets a blind second opinion, keeps both findings and drafts editable feedback without starting another run', async (t) => {
  const { store, run, p, root, record, read, input, change } = await review(t)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  await page.getByRole('button', { name: /Review evidence/ }).click()
  await page.getByText('Second opinion from Codex').click()
  assert.equal(existsSync(record), false)
  assert.equal(await page.getByLabel(/Include before and after/).isChecked(), false)
  change('wait')
  await button('Ask Codex').click()
  for (let i = 0; i < 100 && !existsSync(record); i++) await sleep(20)
  assert.equal(store.occupiedSlots, 1)
  await button('Cancel second opinion').click()
  for (let i = 0; i < 50 && store.occupiedSlots; i++) await sleep(20)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(run.secondOpinion, undefined)
  await page.getByText('Second opinion from Codex').click()
  change('signed-out')
  await button('Ask Codex').click()
  await page
    .getByRole('alert')
    .filter({ hasText: /subscription login/ })
    .waitFor()
  change('ok')
  await button('Ask Codex').click()
  await page.getByText(answer.finding, { exact: true }).waitFor()
  assert.ok(
    await page.locator('.evidence .details').evaluate((el) => el.clientWidth >= el.scrollWidth),
  )
  assert.equal(run.challenge?.verdict, 'clear')
  assert.deepEqual(run.secondOpinion, { ...input, ...answer })
  assert.deepEqual(new Store(root).run(run.id).secondOpinion, run.secondOpinion)
  const call = read()
  assert.equal(call.name, 'codex')
  assert.equal(call.effort, 'high')
  assert.equal(call.png, undefined)
  assert.doesNotMatch(call.prompt, /report-private|previous-verdict/)
  assert.ok(call.prompt.includes(run.goal))
  assert.equal(JSON.parse(call.prompt.split('\n').at(-1)).diff, run.diff)
  await button('Draft revision').click()
  const field = page.getByLabel('What should change?')
  assert.ok((await field.inputValue()).includes(answer.check))
  await field.fill('Keep the title readable against snow.')
  await button('Cancel').click()
  await button('Approve').click()
  await page.getByRole('alert').filter({ hasText: answer.finding }).waitFor()
  assert.equal(store.state.runs.length, 1)
  assert.equal(store.state.localAgent, 'Claude Code')
  assert.equal(run.status, 'review')
  assert.equal(git(p.path, 'rev-parse', 'HEAD'), run.base)
  await assert.rejects(store.secondOpinion(run.id, input, signal), /review has changed/)
})

test('cross-provider review refuses stale requests, wrong agents, missing subscriptions, unconfirmed screenshots and late replies', async (t) => {
  const { store, run, read, input, change, record, p } = await review(t)
  const ask = (overrides: Partial<Parameters<typeof store.secondOpinion>[1]> = {}) =>
    store.secondOpinion(run.id, { ...input, ...overrides }, signal)
  await assert.rejects(ask({ agent: 'Claude Code' }), /different local reviewer/)
  await assert.rejects(ask({ candidate: run.base }), /review has changed/)
  change('signed-out')
  await assert.rejects(ask(), /subscription login/)
  assert.equal(existsSync(record), false)
  change('ok')
  await assert.rejects(ask({ screenshots: true }), /No verified response/)
  assert.equal(read().png, 'iVBORw0KGgoA')
  assert.equal(run.secondOpinion, undefined)
  run.provider = 'Codex'
  const other = { agent: 'Claude Code' as const }
  change('wait')
  const controller = new AbortController()
  const pending = store.secondOpinion(run.id, { ...input, ...other }, controller.signal)
  assert.equal(store.occupiedSlots, 1)
  await assert.rejects(ask(other), /No slot/)
  controller.abort()
  await assert.rejects(pending, /abort/i)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(run.secondOpinion, undefined)
  rmSync(record, { force: true })
  const late = ask(other)
  for (let i = 0; i < 80 && !existsSync(record); i++) await sleep(20)
  assert.equal(read().name, 'claude')
  git(
    p.path,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'Move branch',
  )
  await assert.rejects(late, /branch has changed/)
  assert.equal(store.occupiedSlots, 0)
  assert.equal(run.secondOpinion, undefined)
})
