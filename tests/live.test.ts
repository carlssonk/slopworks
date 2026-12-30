import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'
import { follow, Live } from '../server/live.ts'
import { Store } from '../server/store.ts'

const claude = (content: object[], more = {}) => ({
  type: 'assistant',
  message: { content },
  parent_tool_use_id: null,
  ...more,
})
const use = (name: string, input: object) => ({ type: 'tool_use', name, input })
const codex = (item: object, type = 'item.completed') => ({ type, item })

async function read(isClaude: boolean, events: object[], structured = false, size = 7) {
  const live = new Live()
  return live.watch('run/a', async () => {
    const add = follow(isClaude, '/var/w', structured)!
    const data = Buffer.from(events.map((event) => JSON.stringify(event) + '\n').join(''))
    for (let i = 0; i < data.length; i += size) add(data.subarray(i, i + size))
    return live.read('run/a', 0).entries.map((entry) => entry.kind + ' ' + entry.text)
  })
}

test('live output shows messages and actions from both CLIs without their results', async () => {
  assert.deepEqual(
    await read(true, [
      { type: 'system', subtype: 'init', cwd: '/var/w' },
      claude([{ type: 'text', text: 'I’ll look – first.' }]),
      claude([use('Read', { file_path: '/private/var/w/src/a.ts' })]),
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'SECRET' }] } },
      claude([use('Edit', { file_path: '/var/w/src/a.ts', new_string: 'SECRET' })]),
      claude([use('Bash', { command: 'cat /var/w/a && ls' })]),
      claude([use('Grep', { pattern: 'hike' }), use('Task', { description: 'Find it' })]),
      claude([{ type: 'text', text: 'Hidden' }], { parent_tool_use_id: 'toolu_1' }),
      { type: 'result', result: 'Done.' },
    ]),
    [
      'text I’ll look – first.',
      'read src/a.ts',
      'edit src/a.ts',
      'command cat a && ls',
      'tool Grep · hike',
      'tool Task · Find it',
    ],
  )
  const command = (value: string) =>
    codex({ type: 'command_execution', command: value }, 'item.started')
  assert.deepEqual(
    await read(false, [
      { type: 'thread.started', thread_id: 'x' },
      codex({ type: 'agent_message', text: 'Reading.' }),
      command("/bin/zsh -lc 'echo '\\''hi'\\'''"),
      command('/bin/bash -lc "echo \\"hi\\""'),
      command('/bin/zsh -lc ls'),
      command(`/bin/zsh -lc "sed '/"'^h1 {$/a'"\\\\' x"`),
      codex({ type: 'command_execution', command: 'x', aggregated_output: 'SECRET' }),
      codex({ type: 'file_change', changes: [{ path: '/private/var/w/b.ts' }, { path: 'c.ts' }] }),
      codex({ type: 'mcp_tool_call', server: 'docs', tool: 'find' }),
    ]),
    [
      'text Reading.',
      "command echo 'hi'",
      'command echo "hi"',
      'command ls',
      "command sed '/^h1 {$/a\\' x",
      'edit b.ts',
      'edit c.ts',
      'tool docs · find',
    ],
  )
})

test('live output skips structured answers, broken lines and very long lines', async () => {
  const message = (text: string) => codex({ type: 'agent_message', text })
  assert.deepEqual(await read(false, [message('Looking.'), message('{"reply":"x"}')], true), [
    'text Looking.',
  ])
  const long = message('y'.repeat(2 * 1024 * 1024))
  const shown = await read(false, [message('One'), long, message('z'.repeat(3000))], false, 65536)
  assert.equal(shown[0], 'text One')
  assert.equal(shown.length, 2)
  assert.equal(shown[1].length, 'text '.length + 2001)

  assert.equal(follow(false, '/var/w', false), undefined)
  const live = new Live()
  await live.watch('run/a', async () => {
    const add = follow(false, '/var/w', false)!
    add(Buffer.from('not json\n'))
    for (let i = 0; i < 250; i++) add(Buffer.from(JSON.stringify(message('m' + i)) + '\n'))
    const all = live.read('run/a', 0)
    assert.equal(all.entries.length, 200)
    assert.equal(all.next, 250)
    assert.deepEqual(live.read('run/a', 249).entries, [{ kind: 'text', text: 'm249' }])
    assert.deepEqual(live.read('run/a', 250).entries, [])
    assert.deepEqual(live.read('run/b', 0), { entries: [], next: 0 })
  })
  assert.deepEqual(live.read('run/a', 0), { entries: [], next: 0 })
})

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'live-'))
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.PATH = dir + ':' + path
  const go = join(dir, 'go')
  // Works in two steps and waits for the test in between.
  writeFileSync(
    join(dir, 'claude'),
    `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2)
if(args.includes('status')){console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}));process.exit()}
fs.readFileSync(0)
const say=e=>console.log(JSON.stringify(e)),schema=args.includes('--json-schema')
say({type:'assistant',message:{content:[{type:'text',text:schema?'Looking around.':'Starting the change.'},{type:'tool_use',name:'Bash',input:{command:'cat '+process.cwd()+'/index.html'}}]}})
const wait=setInterval(()=>{
 if(!fs.existsSync(${JSON.stringify(go)}))return
 clearInterval(wait)
 fs.rmSync(${JSON.stringify(go)})
 if(schema)say({type:'result',structured_output:{reply:'It is a heading.',goal:'Rename it'}})
 else{fs.writeFileSync('index.html','<h1>After</h1>');say({type:'result',result:'Done.'})}
},50)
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
  store.add(repo)
  return { store, release: () => writeFileSync(go, '') }
}

test('the owner can watch the agent in chat and while it builds', async (t) => {
  const { store, release } = fixture(t)
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    server.close()
    await browser.close()
  })
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  page.setDefaultTimeout(20000)
  const log = page.getByRole('log', { name: 'Live output' })
  await page.goto('http://127.0.0.1:' + port)
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  const message = page.getByLabel('Planning message')
  await message.fill('What is this?')
  await message.press('Enter')
  await log.getByText('Looking around.').waitFor()
  release()
  await page.getByText('It is a heading.').waitFor()
  assert.equal(await log.count(), 0)

  await page.getByRole('button', { name: 'Start task', exact: true }).click()
  await log.getByText('Starting the change.').waitFor()
  assert.match(await log.innerText(), /\$ cat index\.html/)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  const saved = JSON.stringify(store.state) + readFileSync(store.file, 'utf8')
  assert.ok(!saved.includes('Starting the change.'))
  release()
  await page.getByRole('button', { name: 'Approve', exact: true }).waitFor()
  assert.equal(await log.count(), 0)
  assert.equal(store.state.runs[0].status, 'review')
})
