import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api } from '../server/api.ts'
import { git, inspect } from '../server/git.ts'
import { Store } from '../server/store.ts'
import type { Layer } from '../src/layers.ts'
import { objectives } from '../src/metrics.ts'
import { busy } from '../src/model.ts'

type Agent = 'Codex' | 'Claude Code'
type Call = { from?: string; id: string; prompt: string; schema: boolean }

// Fake CLIs that keep sessions like the real ones: continuing a session copies
// it under a new ID, and an unknown ID fails before anything runs.
function fixture(t: TestContext, agent: Agent) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'conversations-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.PATH = dir + ':' + path
  const log = join(dir, 'calls.jsonl')
  writeFileSync(
    join(dir, agent === 'Codex' ? 'codex' : 'claude'),
    `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2),claude=${agent !== 'Codex'},log=${JSON.stringify(log)}
if(args.includes('status')){
 console.log(claude?JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}):'Logged in using ChatGPT')
 process.exit()
}
const flag=claude?'--resume':'fork'
const from=args.includes(flag)?args[args.indexOf(flag)+1]:undefined
if(from&&claude&&!args.includes('--fork-session'))process.exit(4)
const known=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\\n').map(l=>JSON.parse(l).id):[]
if(from&&(!known.includes(from)||fs.existsSync(${JSON.stringify(join(dir, 'forgotten'))}))){
 console.error(claude?'No conversation found with session ID: '+from:'Error: thread/fork: thread/fork failed: no rollout found for thread id '+from)
 process.exit(1)
}
const raw=fs.readFileSync(0,'utf8'),prompt=claude?JSON.parse(raw).message.content[0].text:raw
const schema=args.includes('--json-schema')||args.includes('--output-schema')
const id=require('node:crypto').randomUUID()
const turn=1+(from?JSON.parse(fs.readFileSync(log,'utf8').trim().split('\\n').find(l=>JSON.parse(l).id===from)).turn:0)
const usage=claude?{input_tokens:10,output_tokens:5}:{input_tokens:10*turn,output_tokens:5*turn},total_cost_usd=0.25*turn
fs.appendFileSync(log,JSON.stringify({from,id,prompt,schema,turn})+'\\n')
if(!claude)console.log(JSON.stringify({type:'thread.started',thread_id:id}))
let text='Done.'
if(schema){
 const asked=/^(Rename|Use)/.test(prompt)
 const answer=prompt.includes('Independently attempt')?{verdict:'clear',finding:'Fine',check:'Look'}:{reply:'It is a heading.',goal:asked?'Rename the heading':''}
 if(claude){console.log(JSON.stringify({type:'result',session_id:id,usage,total_cost_usd,structured_output:answer}));process.exit()}
 text=JSON.stringify(answer)
}else if(/^[^\\n]*\\?/.test(prompt)&&!prompt.includes('Owner: '))text='Which colour?'
else fs.writeFileSync('index.html','<h1>'+id+'</h1>')
if(claude)console.log(JSON.stringify({type:'result',session_id:id,usage,total_cost_usd,result:text}))
else{fs.writeFileSync(args[args.indexOf('-o')+1],text);console.log(JSON.stringify({type:'turn.completed',usage}))}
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
  store.state.localAgent = agent
  const p = store.add(repo)
  const calls = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Call)
  const chat = (message: string, more: object = {}, from = store) =>
    from.refine(
      p.id,
      {
        message,
        goal: '',
        version: p.version ?? p.id,
        agent,
        evidence: '',
        answers: [],
        criteria: '',
        interview: false,
        ...more,
      },
      new AbortController().signal,
    ) as Promise<{ reply: string; goal: string; conversation?: string }>
  const build = async (goal: string, options: object = {}, parent?: string, feedback?: string) => {
    const run = store.start(p.id, goal, '', parent, feedback, options)
    await store.execute(run)
    assert.equal(run.status, 'review', run.error)
    return run
  }
  return { dir, store, p, calls, chat, build, forget: join(dir, 'forgotten') }
}

for (const agent of ['Codex', 'Claude Code'] as const) {
  test(agent + ' keeps one conversation from chat through build and feedback', async (t) => {
    const { dir, store, p, calls, chat, build } = fixture(t, agent)
    p.wildcard = { goals: ['Hidden goal'], principles: [] }
    const first = await chat('What is on this page?', { evidence: 'trace one' })
    assert.equal(first.reply, 'It is a heading.')
    const second = await chat('Rename it', {
      evidence: 'trace one',
      conversation: first.conversation,
      history: [{ question: 'What is on this page?', reply: first.reply }],
    })
    assert.equal(second.conversation, first.conversation)
    const run = await build(second.goal, { conversation: second.conversation })
    const next = await build(run.goal, {}, run.id, 'Make it shorter')
    const log = calls()
    assert.deepEqual(
      log.map((call) => call.from),
      [undefined, log[0].id, log[1].id, log[2].id],
    )
    // The owner's words lead each message and nothing already said is repeated.
    assert.match(log[0].prompt, /^What is on this page\?\n\n/)
    assert.match(log[0].prompt, /trace one/)
    assert.equal(log[1].prompt, 'Rename it')
    assert.match(log[2].prompt, /^Rename the heading\n\n/)
    assert.match(log[2].prompt, /you can change files now/)
    assert.equal(
      log[3].prompt,
      'Make it shorter\n\nYou are in a new checkout, so earlier paths no longer exist. It has your latest version. Do not push, publish or deploy. Only text files can be collected, up to 100 changed files.',
    )
    assert.ok(!log.some((call) => call.prompt.includes('Hidden goal')))
    assert.deepEqual(
      log.map((call) => call.schema),
      [true, true, false, false],
    )
    // The CLIs report running totals. Each run counts only its own message.
    for (const item of [run, next]) {
      assert.equal(item.usage?.tokens, 15)
      assert.equal(item.usage?.estimateUsd, agent === 'Codex' ? undefined : 0.25)
    }

    // The browser and the saved state never see a CLI session ID.
    const app = api(store, 4399)
    const page = await app.request('http://127.0.0.1:4399/api/state', {
      headers: { host: '127.0.0.1:4399' },
    })
    assert.equal(page.status, 200)
    const visible = (await page.text()) + readFileSync(store.file, 'utf8')
    for (const { id } of log.slice(0, 3)) assert.ok(!visible.includes('"' + id + '"'))
    assert.ok(!second.conversation!.includes(log[1].id))

    // Feedback still continues the conversation after a restart.
    const reopened = new Store(join(dir, 'state'))
    const last = reopened.start(p.id, run.goal, '', next.id, 'Undo that')
    await reopened.execute(last)
    assert.equal(calls().at(-1)!.from, log[3].id)
  })

  test(agent + ' starts again with the full context when the session is gone', async (t) => {
    const { calls, chat, build, forget } = fixture(t, agent)
    const first = await chat('What is on this page?')
    const run = await build('Rename the heading')
    writeFileSync(forget, '')
    const history = [{ question: 'What is on this page?', reply: first.reply }]
    const again = await chat('Use a shorter one', { conversation: first.conversation, history })
    assert.equal(again.goal, 'Rename the heading')
    let last = calls().at(-1)!
    assert.equal(last.from, undefined)
    assert.match(last.prompt, /^Use a shorter one\n\n[\s\S]*It is a heading\./)
    await build(run.goal, {}, run.id, 'Make it shorter')
    last = calls().at(-1)!
    assert.equal(last.from, undefined)
    assert.match(last.prompt, /Original request:\nRename the heading/)
    assert.match(last.prompt, /Make it shorter/)
  })
}

test('only the build and its feedback continue a conversation', async (t) => {
  const { store, p, calls, chat, build } = fixture(t, 'Codex')
  const { conversation } = await chat('Rename it')
  const layers: Layer[] = ['challenge']
  const run = await build('Rename the heading', { conversation, layers })
  assert.equal(run.challenge?.verdict, 'clear')
  const review = calls().at(-1)!
  assert.match(review.prompt, /Independently attempt/)
  assert.equal(review.from, undefined)
  store.decide(run.id, 'reject', 'Try again')

  // Unknown tokens, a session ID used as a token and new settings start afresh.
  for (const token of [crypto.randomUUID(), calls()[0].id]) {
    const other = await build('Rename the heading', { conversation: token })
    assert.equal(calls().at(-1)!.from, undefined)
    store.decide(other.id, 'reject', 'Try again')
  }
  const changed = store.configure(
    p.id,
    { ...inspect(p.path).profile, instructions: 'Use British English.' },
    run.base,
  )
  const fresh = store.start(changed.id, 'Rename the heading', '', undefined, undefined, {
    conversation,
  })
  await store.execute(fresh)
  assert.equal(calls().at(-1)!.from, undefined)
  assert.match(calls().at(-1)!.prompt, /Use British English/)
})

test('switching agents does not carry a conversation across', async (t) => {
  const { dir, store, p, calls, build } = fixture(t, 'Codex')
  const run = await build('Rename the heading')
  const codex = calls().length
  // The other CLI records to the same log.
  const script = readFileSync(join(dir, 'codex'), 'utf8')
  writeFileSync(join(dir, 'claude'), script.replace('claude=false', 'claude=true'), { mode: 0o700 })
  store.state.localAgent = 'Claude Code'
  const next = store.start(p.id, run.goal, '', run.id, 'Make it shorter')
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(calls().length, codex + 1)
  assert.equal(calls().at(-1)!.from, undefined)
  assert.match(calls().at(-1)!.prompt, /Original request/)
  assert.ok(existsSync(join(dir, 'state', 'conversations.json')))
})

for (const agent of ['Codex', 'Claude Code'] as const)
  test(agent + ' can answer without a change and continue after a reply', async (t) => {
    const { store, p, calls, chat, forget } = fixture(t, agent)
    await chat('Hello')
    const ask = async (goal: string, parent?: string, feedback?: string) => {
      const run = store.start(p.id, goal, '', parent, feedback)
      await store.execute(run)
      assert.equal(run.status, 'answered', run.error)
      assert.equal(run.answer, 'Which colour?')
      return run
    }
    const settle = async () => {
      for (let i = 0; i < 400 && store.state.runs.some(busy); i++)
        await new Promise((done) => setTimeout(done, 50))
      return store.state.runs[0]
    }
    // A task waiting for this one waits for the reply too.
    const first = store.start(p.id, 'Can you change the heading?', '')
    const waiting = store.start(p.id, 'Later', '', undefined, undefined, { waitFor: first.id })
    await store.execute(first)
    assert.equal(first.status, 'answered', first.error)
    assert.equal(waiting.waitFor, first.id)
    store.decide(first.id, 'reply', 'And in which size?')
    assert.throws(() => store.decide(first.id, 'reply', 'Twice'), /no longer open/)
    const second = store.state.runs[0]
    for (let i = 0; i < 400 && busy(second); i++) await new Promise((done) => setTimeout(done, 50))
    assert.equal(second.status, 'answered', second.error)
    assert.equal(calls().at(-1)!.from, calls().at(-2)!.id)
    assert.match(
      calls().at(-1)!.prompt,
      /^And in which size\?\n\nYou are in a new checkout, so earlier paths no longer exist\. Do not push/,
    )
    assert.equal(waiting.status, 'queued')
    assert.equal(waiting.waitFor, second.id)
    store.decide(waiting.id, 'cancel', '')
    store.decide(second.id, 'reply', 'Blue')
    const built = await settle()
    assert.equal(built.status, 'review', built.error)
    assert.deepEqual(built.discussion, [
      { answer: 'Which colour?', reply: 'And in which size?' },
      { answer: 'Which colour?', reply: 'Blue' },
    ])
    assert.equal(objectives(store.state.runs).filter((o) => o.root === first).length, 1)
    assert.equal(objectives(store.state.runs).find((o) => o.root === first)!.attempts.length, 3)

    // Feedback can be answered as well. The review stays open until it changes.
    const asked = await ask(built.goal, built.id, 'Is this readable?')
    assert.equal(built.status, 'review')
    writeFileSync(forget, '')
    store.decide(asked.id, 'reply', 'Make it darker')
    const revised = await settle()
    assert.equal(revised.status, 'review', revised.error)
    assert.equal(revised.parent, built.id)
    assert.equal(built.status, 'revised')
    const last = calls().at(-1)!
    assert.equal(last.from, undefined)
    assert.match(last.prompt, /Is this readable\?[\s\S]*You: Which colour\?\nOwner: Make it darker/)

    const dropped = await ask('Is it fast?')
    store.decide(dropped.id, 'dismiss', '')
    assert.throws(() => store.decide(dropped.id, 'reply', 'Yes'), /no longer open/)
  })

test('an edited retry sends the edited request in full', async (t) => {
  const { dir, store, p, calls, build } = fixture(t, 'Codex')
  const run = await build('Rename the heading')
  const script = readFileSync(join(dir, 'codex'), 'utf8')
  writeFileSync(join(dir, 'codex'), '#!/usr/bin/env node\nprocess.exit(1)\n', { mode: 0o700 })
  const failed = store.start(p.id, run.goal, '', run.id, 'Make it shorter')
  await store.execute(failed)
  assert.equal(failed.status, 'failed')
  writeFileSync(join(dir, 'codex'), script, { mode: 0o700 })
  store.decide(failed.id, 'retry', '', undefined, undefined, { goal: 'New wording', criteria: '' })
  for (let i = 0; i < 400 && store.state.runs.some(busy); i++)
    await new Promise((done) => setTimeout(done, 50))
  assert.equal(calls().at(-1)!.from, undefined)
  assert.match(calls().at(-1)!.prompt, /New wording[\s\S]*Make it shorter/)
})

test('the task page continues its conversation after a reload and forgets it when cleared', async (t) => {
  const { store, calls } = fixture(t, 'Claude Code')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  page.on('dialog', (dialog) => dialog.accept())
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const message = page.getByLabel('Planning message')
  const replies = page.getByText('It is a heading.')
  await page.goto('http://127.0.0.1:' + port)
  await button('New task').click()
  await message.fill('What is on this page?')
  await message.press('Enter')
  await replies.first().waitFor()
  await page.reload()
  await button('New task').click()
  await message.fill('Rename it')
  await message.press('Enter')
  await replies.nth(1).waitFor()
  await button('Start task').click()
  await button('Approve').waitFor()
  await button('Redirect').click()
  await page.getByRole('textbox').last().fill('Make it shorter')
  await button('Start revision').click()
  for (let i = 0; i < 200 && calls().length < 4; i++) await page.waitForTimeout(100)
  const log = calls()
  assert.deepEqual(
    log.map((call) => call.from),
    [undefined, log[0].id, log[1].id, log[2].id],
  )
  assert.match(log[3].prompt, /^Make it shorter\n\n/)

  await button('New task').click()
  await message.fill('What is on this page?')
  await message.press('Enter')
  await replies.first().waitFor()
  await button('More planning options').click()
  await button('Clear draft').click()
  await message.fill('And now?')
  await message.press('Enter')
  await replies.first().waitFor()
  assert.equal(calls().at(-1)!.from, undefined)
})

test('the owner can reply to an answer in the feed', async (t) => {
  const { store, p, calls } = fixture(t, 'Codex')
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  await store.execute(store.start(p.id, 'Can you change the heading?', ''))
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  page.setDefaultTimeout(20000)
  await page.goto('http://127.0.0.1:' + port)
  await page.getByText('Codex replied').waitFor()
  await page.getByText('Which colour?', { exact: true }).waitFor()
  assert.equal(await page.getByText('Last run failed').count(), 0)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  const reply = page.getByLabel('Reply to the agent')
  await reply.fill('Blue')
  await reply.press('Enter')
  await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  assert.equal(await page.getByText('Codex replied').count(), 0)
  assert.match(calls().at(-1)!.prompt, /^Blue\n\n/)
})
