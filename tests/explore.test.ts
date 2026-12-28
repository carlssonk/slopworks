import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { blob, git } from '../server/git.ts'
import { codex, instructions, type Builder } from '../server/builder.ts'
import { busy, type Run } from '../src/model.ts'
import { revisionHistory } from '../src/revisions.ts'

const goal = 'Emphasize the destination'
const directions = ['Use gold text', 'Use blue text']
const file = 'style.css'
const build: Builder = async (p, r, start) => ({
  [file]:
    blob(p.path, start, file).toString() +
    '\nh1{' +
    (r.feedback
      ? 'font-style:italic'
      : r.direction === directions[0]
        ? 'color:gold'
        : 'color:blue') +
    '}',
})
function fixture(t: TestContext, builder: Builder = build) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-explore-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'repo')
  cpSync('sample/site', path, { recursive: true })
  git(path, 'init', '-b', 'main')
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const store = new Store(dir, builder)
  const p = store.add(path)
  const start = (plans = directions) =>
    store.start(p.id, goal, '', undefined, undefined, { mode: 'explore', directions: plans })
  return { dir, path, store, p, start }
}
async function done(run: Run) {
  for (let i = 0; i < 600 && busy(run); i++) await wait(50)
  assert.equal(run.status, 'review', run.error)
}
test('Explore keeps one reservation and stable labels, independent refs, evidence and approvals after restart', async (t) => {
  const prompts: string[] = []
  const { dir, path, store, p, start } = fixture(t, async (...args) => {
    prompts.push(instructions(...args))
    assert.equal(args[2], args[1].base)
    assert.equal(args[1].explore, undefined)
    return build(...args)
  })
  assert.throws(() => start(['Blue', '  blue ']), /different approaches/)
  const run = start()
  const task = store.execute(run)
  await assert.rejects(store.execute(run), /already dispatched/)
  assert.throws(() => start(), /busy/)
  await task
  assert.equal(run.status, 'review', run.error)
  assert.equal(store.state.runs.length, 1)
  assert.throws(() => store.start(p.id, 'Other', ''), /open review/)
  const [a, b] = run.explore!.options
  assert.notEqual(a.candidate, b.candidate)
  assert.ok(prompts[0].includes(a.direction!) && !prompts[0].includes(b.direction!))
  assert.ok(prompts[1].includes(b.direction!) && !prompts[1].includes(a.direction!))
  for (const o of [a, b]) {
    assert.equal(o.status, 'review', o.error)
    assert.equal(git(path, 'rev-parse', 'refs/slopworks/' + o.id), o.candidate)
    assert.equal(git(path, 'rev-parse', o.candidate + '^'), run.base)
  }
  const restored = new Store(dir, build)
  assert.deepEqual(
    restored.run(run.id).explore!.options.map((o) => o.id),
    [a.id, b.id],
  )
  const approve = (id?: string) =>
    restored.decide(run.id, 'approve', '', undefined, undefined, undefined, id)
  assert.throws(() => approve(), /verified alternative/)
  assert.throws(() => approve(crypto.randomUUID()), /verified alternative/)
  assert.throws(() => restored.decide(a.id, 'approve', ''), /Unknown run/)
  assert.equal(git(path, 'rev-parse', 'HEAD'), run.base)
  git(path, 'update-ref', 'refs/slopworks/' + b.id, a.candidate!)
  assert.throws(() => approve(b.id), /no longer matches/)
  git(path, 'update-ref', 'refs/slopworks/' + b.id, b.candidate!)
  approve(b.id)
  assert.equal(git(path, 'rev-parse', 'HEAD'), b.candidate)
  assert.equal(restored.run(run.id).explore!.chosen, b.id)
  assert.throws(() => approve(a.id), /not available/)
})
test('Explore retries only a failed option and redirects from the chosen commit with its image', async (t) => {
  let fail = true
  const starts: string[] = []
  let attachment: string | undefined
  const { store, start, dir, path } = fixture(t, async (...args) => {
    starts.push(args[2])
    if (fail && args[1].direction === directions[1]) throw Error('offline')
    attachment = args[4]
    return build(...args)
  })
  const run = start()
  await store.execute(run)
  await done(run)
  const failed = run.explore!.options.find((o) => o.status === 'failed')!
  const good = run.explore!.options.find((o) => o.status === 'review')!
  const evidence = readFileSync(join(dir, good.id, 'mobile-after.png'))
  assert.throws(
    () => store.decide(run.id, 'approve', '', undefined, undefined, undefined, failed.id),
    /verified/,
  )
  store.state.localAgent = 'Codex'
  assert.throws(
    () => store.decide(run.id, 'retry', '', undefined, undefined, undefined, failed.id),
    /connection changed/,
  )
  delete store.state.localAgent
  fail = false
  store.decide(run.id, 'retry', '', undefined, undefined, undefined, failed.id)
  await done(run)
  assert.equal(failed.status, 'review', failed.error)
  assert.equal(starts.length, 3)
  assert.deepEqual(readFileSync(join(dir, good.id, 'mobile-after.png')), evidence)
  store.decide(
    run.id,
    'redirect',
    'Italic',
    { device: 'desktop', x: 0, y: 0, width: 20, height: 30 },
    undefined,
    undefined,
    failed.id,
  )
  const next = store.state.runs[0]
  await done(next)
  assert.equal(attachment, join(dir, failed.id, 'desktop-after.png'))
  assert.equal(starts.at(-1), failed.candidate)
  assert.match(next.diff!, /color:blue/)
  assert.equal(git(path, 'rev-parse', 'HEAD'), run.base)
  assert.equal(run.explore?.chosen, failed.id)
  assert.deepEqual(revisionHistory(next, store.state.runs), [next, run])
  assert.throws(() => store.decide(run.id, 'approve', '', undefined, undefined, undefined, good.id))
  store.decide(next.id, 'approve', '')
  assert.equal(git(path, 'rev-parse', 'HEAD'), next.candidate)
})
test('Explore blocks a moved branch and rechecks only the selected alternative before approval', async (t) => {
  const { store, start, path } = fixture(t)
  const run = start()
  await store.execute(run)
  const chosen = run.explore!.options[1]
  writeFileSync(join(path, 'readme.txt'), 'update')
  git(path, 'add', '.')
  git(
    path,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Move branch',
  )
  const head = git(path, 'rev-parse', 'HEAD')
  assert.throws(
    () => store.decide(run.id, 'approve', '', undefined, undefined, undefined, chosen.id),
    /branch has changed/,
  )
  store.decide(run.id, 'refresh', '', undefined, undefined, undefined, chosen.id)
  const next = store.state.runs[0]
  await done(next)
  assert.equal(next.base, head)
  assert.equal(git(path, 'rev-parse', 'HEAD'), head)
  assert.equal(
    blob(path, next.candidate!, file).toString(),
    blob(path, chosen.candidate!, file).toString(),
  )
})
async function openFeed(t: TestContext, store: Store) {
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No local test port')
  port = address.port
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('http://127.0.0.1:' + port)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  return { page, click, errors }
}
test('Explore revision history retrieves the marked screenshot from B and keeps both originals read-only', async (t) => {
  const { store, start } = fixture(t)
  const group = start()
  await store.execute(group)
  const b = group.explore!.options[1]
  store.decide(
    group.id,
    'redirect',
    'Italic',
    { device: 'desktop', x: 0, y: 0, width: 20, height: 30 },
    undefined,
    undefined,
    b.id,
  )
  const revision = store.state.runs[0]
  await done(revision)
  const { page, click, errors } = await openFeed(t, store)
  await click('View full description')
  const marked = page.locator('dialog .region-image img')
  assert.equal(await marked.getAttribute('src'), '/api/media/' + b.id + '/desktop-after.png')
  await marked.evaluate((image) => (image as HTMLImageElement).decode())
  await click('Close')
  await click('View diff')
  await click('Previous revision')
  for (const letter of ['A', 'B']) {
    await click('Review ' + letter)
    assert.equal(await page.getByRole('button', { name: /Approve|Reject|Redirect/ }).count(), 0)
    await click('Compare alternatives')
  }
  await click('Next revision')
  await click('View diff')
  assert.equal(await page.locator('article pre').textContent(), revision.diff)
  assert.deepEqual(errors, [])
})
test('local Explore creates a blind comparison, opens the right evidence, and approves B via the UI', async (t) => {
  const { store, path } = fixture(t)
  const { page, click, errors } = await openFeed(t, store)
  await click('New objective')
  await click('Explore')
  await page.getByLabel('What should change?').fill(goal)
  await page.getByLabel('First approach').fill(directions[0])
  await page.getByLabel('Second approach').fill(directions[1])
  await click('Build alternatives')
  await page.getByRole('button', { name: 'Review B' }).waitFor()
  const run = store.state.runs[0]
  const b = run.explore!.options[1]
  assert.equal(await page.getByText(b.direction!, { exact: false }).count(), 0)
  await click('Reveal approaches')
  assert.ok((await page.locator('article').innerText()).includes(b.direction!))
  await click('Hide approaches')
  await page.reload()
  await click('Original')
  await click('Compare')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Mobile')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await click('Review B')
  assert.ok(await page.locator('img[src*="' + b.id + '/mobile-after"]').count())
  await click('View diff')
  assert.equal(await page.locator('article pre').textContent(), b.diff)
  await click('Close panel')
  await click('Compare alternatives')
  await click('Review B')
  await click('Approve')
  await click('Merge locally')
  await page.getByText(/Merged locally into main/).waitFor()
  assert.equal(git(path, 'rev-parse', 'HEAD'), b.candidate)
  assert.deepEqual(errors, [])
})

test('identical edits cannot become two choices and cancelling a queued retry preserves A', async (t) => {
  const { store, start, path, dir } = fixture(t, async (p, r, start, signal) =>
    build(p, { ...r, direction: directions[0] }, start, signal),
  )
  const run = start()
  await store.execute(run)
  const [a, b] = run.explore!.options
  assert.equal(a.status, 'review')
  assert.match(b.error!, /identical edits/)
  const other = join(dir, 'other')
  cpSync(path, other, { recursive: true })
  const blocker = store.start(store.add(other).id, 'Something else', '')
  store.decide(run.id, 'retry', '', undefined, undefined, undefined, b.id)
  assert.equal(run.status, 'queued')
  store.decide(run.id, 'cancel', '')
  await wait(10)
  assert.equal(run.status, 'review')
  assert.equal(b.status, 'failed')
  store.decide(run.id, 'reject', 'Keep current design')
  assert.equal(git(path, 'rev-parse', 'HEAD'), run.base)
  assert.throws(() => store.decide(run.id, 'approve', '', undefined, undefined, undefined, a.id))
  store.decide(blocker.id, 'cancel', '')
  await store.execute(blocker)
})

test('Explore browser builds plan shared acceptance once and cannot spend two code repairs', async (t) => {
  const calls: string[] = []
  const plans = gate()
  const builder: Builder = async (p, r, start) => {
    calls.push(r.repairReason ? 'repair' : 'build')
    const source = blob(p.path, start, 'index.html').toString()
    return {
      'index.html': r.repairReason
        ? source.replace('void 0', "this.textContent='Saved'")
        : source + '<button id="save" onclick="void 0">Save</button>',
    }
  }
  builder.ask = async (prompt, signal) => {
    if (prompt.includes('Before implementation')) {
      calls.push('criteria')
      return JSON.stringify([{ label: 'Save the hike', interactive: true }])
    }
    calls.push('plan')
    if (calls.filter((call) => call === 'plan').length === 2) plans.open()
    await Promise.race([plans.promise, once(signal, 'abort')])
    return JSON.stringify([{ click: '#save' }, { test: 1, text: 'Saved' }])
  }
  const { store, dir } = fixture(t, builder)
  const path = join(dir, 'browser')
  cpSync('examples/browser', path, { recursive: true })
  git(path, 'init', '-b', 'main')
  git(path, 'add', '.')
  git(path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  store.state.parallel = 2
  const run = store.start(store.add(path).id, 'Save the hike', '', undefined, undefined, {
    mode: 'explore',
    directions: ['In the form', 'In the list'],
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  const options = run.explore!.options
  const winner = options.find((o) => o.id === run.explore!.correction)!
  const other = options.find((o) => o !== winner)!
  assert.equal(winner.status, 'review', winner.error)
  assert.equal(other.status, 'failed')
  assert.match(other.error!, /shared correction/)
  assert.deepEqual(calls, ['criteria', 'build', 'build', 'plan', 'plan', 'repair'])
})

function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, promise }
}

test(
  'Explore fills spare capacity, hands a finished slot to the queue and preserves a verified sibling on stop and restart',
  { timeout: 30000 },
  async (t) => {
    const started: Run[] = []
    const gates = [gate(), gate()]
    const { store, start, dir, path } = fixture(t, async (...args) => {
      const [, item, , signal] = args
      started.push(item)
      if (item.direction) await gates[started.length - 1].promise
      else await once(signal, 'abort')
      return build(...args)
    })
    const other = join(dir, 'other')
    cpSync(path, other, { recursive: true })
    const project = store.add(other)
    const run = start()
    const task = store.execute(run)
    const [a, b] = run.explore!.options
    await wait(0)
    assert.deepEqual(started, [a])
    assert.equal(b.status, 'queued')
    store.state.parallel = 2
    store.drain()
    await wait(0)
    assert.deepEqual(started, [a, b])
    assert.equal(store.occupiedSlots, 2)
    const queued = store.start(project.id, 'Other', '')
    const waiting = store.execute(queued)
    assert.equal(queued.status, 'queued')
    gates[1].open()
    await done(b)
    assert.equal(a.status, 'building')
    assert.equal(store.occupiedSlots, 2)
    assert.equal(started[2], queued)
    assert.throws(
      () => store.decide(run.id, 'approve', '', undefined, undefined, undefined, b.id),
      /not available/,
    )
    const recovery = join(dir, 'restart')
    cpSync(join(dir, 'state.json'), join(recovery, 'state.json'))
    const restored = new Store(recovery, build)
    const saved = restored.run(run.id)
    assert.equal(saved.status, 'review')
    assert.equal(saved.explore!.options[1].candidate, b.candidate)
    assert.equal(saved.explore!.options[0].status, 'failed')
    assert.equal(restored.occupiedSlots, 0)
    store.decide(run.id, 'cancel', '')
    await wait(0)
    assert.throws(() => start(), /busy/)
    gates[0].open()
    await task
    assert.equal(store.occupiedSlots, 1)
    assert.equal(run.status, 'review')
    assert.equal(a.status, 'failed')
    assert.equal(a.candidate, undefined)
    assert.equal(b.status, 'review')
    store.decide(queued.id, 'cancel', '')
    await waiting
    assert.equal(store.occupiedSlots, 0)
    assert.equal(git(path, 'rev-parse', 'HEAD'), run.base)
  },
)

test('Explore stops both attempts, withdraws a waiting sibling and does not leak slots', async (t) => {
  for (const limit of [1, 2]) {
    const aborted: string[] = []
    const { store, start } = fixture(t, async (_, item, __, signal) => {
      await once(signal, 'abort')
      aborted.push(item.id)
      throw Error('Stopped')
    })
    store.state.parallel = limit
    const run = start()
    const task = store.execute(run)
    await wait(0)
    assert.equal(store.occupiedSlots, limit)
    store.decide(run.id, 'cancel', '')
    store.state.parallel = 3
    store.drain()
    await task
    assert.equal(run.status, 'cancelled')
    assert.equal(aborted.length, limit)
    assert.equal(store.occupiedSlots, 0)
    assert.ok(run.explore!.options.every((o) => o.status === 'failed'))
  }
})

test('Two concurrent identical edits only produce one selectable commit', async (t) => {
  const { store, start } = fixture(t, async (p, r, start, signal) =>
    build(p, { ...r, direction: directions[0] }, start, signal),
  )
  store.state.parallel = 2
  const run = start()
  await store.execute(run)
  assert.equal(run.status, 'review')
  assert.equal(run.explore!.options.filter((o) => o.status === 'review').length, 1)
  const failed = run.explore!.options.find((o) => o.status === 'failed')!
  assert.match(failed.error!, /identical edits/)
  assert.equal(failed.saved, undefined)
  assert.throws(
    () => store.decide(run.id, 'approve', '', undefined, undefined, undefined, failed.id),
    /verified/,
  )
})

test('Explore keeps builder choices paired with directions after shuffling and routes to separate local sessions', async (t) => {
  const { store, dir, p } = fixture(t)
  assert.throws(
    () =>
      store.start(p.id, goal, '', undefined, undefined, {
        mode: 'explore',
        directions,
        builders: ['Codex', 'default'],
      }),
    /configured adapter/,
  )
  store.builder = codex
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
  })
  for (const name of ['codex', 'claude']) {
    writeFileSync(
      join(dir, name),
      `#!/usr/bin/env node
const fs=require('node:fs'),claude=${name === 'claude'}
if(process.argv.includes('status')){
  console.log(claude?JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}):'Logged in using ChatGPT')
}else{
  const input=fs.readFileSync(0,'utf8')
  const prompt=claude?JSON.parse(input).message.content[0].text:input
  const source=JSON.parse(prompt.split('\\n').at(-1))['style.css']
  fs.writeFileSync(__dirname+'/${name}.txt',process.cwd()+'\\n'+prompt)
  const edits=[{path:'style.css',content:source+'\\nh1{color:'+(claude?'blue':'gold')+'}'}]
  if(claude) console.log(JSON.stringify({type:'result',structured_output:{edits}}))
  else fs.writeFileSync('result.json',JSON.stringify({edits}))
}
`,
      { mode: 0o700 },
    )
  }
  process.env.PATH = dir + ':' + path
  store.state.parallel = 2
  const { page, click, errors } = await openFeed(t, store)
  await click('New objective')
  await click('Explore')
  await page.getByLabel('What should change?').fill(goal)
  await page.getByLabel('First approach').fill(directions[0])
  await page.getByLabel('Second approach').fill(directions[1])
  await page.getByLabel('First builder').selectOption('Codex')
  await page.getByLabel('Second builder').selectOption('Claude Code')
  await click('Build alternatives')
  await page.getByRole('button', { name: 'Review B' }).waitFor()
  const run = store.state.runs[0]
  const sessions = new Set<string>()
  for (const item of run.explore!.options) {
    const first = item.direction === directions[0]
    assert.equal(item.provider, first ? 'Codex' : 'Claude Code')
    const prompt = readFileSync(join(dir, first ? 'codex.txt' : 'claude.txt'), 'utf8')
    sessions.add(prompt.split('\n')[0])
    assert.ok(prompt.includes(item.direction!))
    assert.ok(!prompt.includes(directions[first ? 1 : 0]))
    assert.match(item.diff!, first ? /color:gold/ : /color:blue/)
  }
  assert.equal(sessions.size, 2)
  assert.doesNotMatch(await page.locator('article').innerText(), /Claude Code|Codex/)
  await click('Reveal approaches')
  assert.match(await page.locator('article').innerText(), /Claude Code/)
  assert.deepEqual(errors, [])
})

test('Explore feed counts both builders and responds to a capacity change while running', async (t) => {
  const { store, start } = fixture(t, async (_, __, ___, signal) => {
    await once(signal, 'abort')
    throw Error('Stopped')
  })
  const run = start()
  const task = store.execute(run)
  try {
    const { page, click, errors } = await openFeed(t, store)
    await page.getByText('1/1 busy').waitFor()
    await page.getByText(/A Building · B Queued/).waitFor()
    await click('Agents')
    await page.getByLabel('Parallel jobs').selectOption('2')
    await click('Save settings')
    await page.getByText('2/2 busy').waitFor()
    await page
      .getByRole('button', { name: /Review feed/ })
      .first()
      .click()
    await page.getByText(/A Building · B Building/).waitFor()
    await page.setViewportSize({ width: 375, height: 812 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
    await click('Stop')
    await task
    assert.equal(store.occupiedSlots, 0)
    assert.equal(run.status, 'cancelled')
    assert.deepEqual(errors, [])
  } finally {
    store.active.get(run.id)?.abort()
    await task
  }
})
