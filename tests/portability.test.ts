import { fullWorkflow } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  writeFileSync,
  statSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  realpathSync,
  existsSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { example } from '../server/examples.ts'
import { blob, git, snapshot, inspect, connect, checkSnapshotCapacity } from '../server/git.ts'
import { runScenario } from '../server/providers/browser.ts'
import { execute, inSnapshot } from '../server/workspace.ts'
import { viewsFor, views, type Run } from '../src/model.ts'

function temporary(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-portable-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function evidence(store: Store, run: Run) {
  assert.equal(run.status, 'review', run.error)
  assert.ok(run.recording)
  const project = store.project(run.project)
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.base)
  assert.equal(git(project.path, 'status', '--porcelain'), '')
  const files = (name: string) => readFileSync(join(store.dir, run.id, name))
  for (const view of viewsFor(run.recording.kind)) {
    for (const side of ['before', 'after']) {
      const prefix = view + '-' + side
      const png = files(prefix + '.png')
      assert.equal(png.readUInt32BE(16), views[view].width)
      assert.equal(png.readUInt32BE(20), views[view].height)
      assert.equal(files(prefix + '.webm').readUInt32BE(0), 0x1a45dfa3)
    }
    assert.ok(!files(view + '-before.png').equals(files(view + '-after.png')))
  }
}

test('streamed snapshots preserve binary, empty and executable files and handle cancellation', async (t) => {
  const repo = temporary(t)
  git(repo, 'init', '-b', 'main')
  const bytes = Buffer.alloc(512 * 1024 + 19, Buffer.from([0, 10, 255, 1, 13]))
  writeFileSync(join(repo, 'index.html'), '<h1>Hello</h1>')
  writeFileSync(join(repo, 'binary file.bin'), bytes)
  writeFileSync(join(repo, 'empty'), '')
  writeFileSync(join(repo, 'check'), '#!/bin/sh\n', { mode: 0o700 })
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Fixture')
  const project = connect(repo)
  const base = git(repo, 'rev-parse', 'HEAD')
  writeFileSync(join(repo, 'binary file.bin'), 'changed')
  writeFileSync(join(repo, 'untracked'), 'skip')
  const dir = await inSnapshot(project, base, new AbortController().signal, async (root) => {
    assert.deepEqual(readFileSync(join(root, 'binary file.bin')), bytes)
    assert.equal(statSync(join(root, 'empty')).size, 0)
    assert.equal(statSync(join(root, 'check')).mode & 0o777, 0o700)
    assert.equal(existsSync(join(root, 'untracked')), false)
    return root
  })
  assert.ok(!existsSync(dir))

  const controller = new AbortController()
  const pending = inSnapshot(project, base, controller.signal, async () =>
    assert.fail('Unexpected verification'),
  )
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.throws(() => checkSnapshotCapacity([{ size: Number.MAX_SAFE_INTEGER }]), /free disk space/)
  assert.throws(() => checkSnapshotCapacity(Array(5001).fill({ size: 0 })), /5,000 files/)
})

test('CLI checks and output are captured from pinned copies, failures preserve the review', async (t) => {
  const dir = temporary(t)
  const store = new Store(dir, async () => ({ 'report.mjs': 'process.exit(4)' }))
  const run = await example(store, 'cli')
  evidence(store, run)
  const project = store.project(run.project)
  assert.ok(project.runner)
  const scratch = await inSnapshot(
    {
      ...project,
      runner: {
        ...project.runner,
        setup: ['node', '-e', "require('fs').copyFileSync('report.mjs','generated.mjs')"],
        check: ['node', '--check', 'generated.mjs'],
      },
    },
    run.base,
    new AbortController().signal,
    async (root) => {
      assert.deepEqual(
        readFileSync(join(root, 'generated.mjs')),
        blob(project.path, run.base, 'report.mjs'),
      )
      return root
    },
  )
  assert.ok(!existsSync(scratch))
  assert.ok(!existsSync(join(project.path, 'generated.mjs')))
  assert.throws(
    () =>
      store.decide(run.id, 'redirect', 'x', { device: 'desktop', x: 0, y: 0, width: 5, height: 5 }),
    /verified revision/,
  )
  const retry = fullWorkflow(
    store.start(run.project, run.goal, run.criteria, run.id, 'Break the command'),
  )
  await store.execute(retry)
  assert.equal(retry.status, 'failed')
  assert.match(retry.error!, /exited with 4/)
  assert.equal(run.status, 'review')
  store.decide(run.id, 'approve', '')
  assert.equal(git(project.path, 'rev-parse', 'HEAD'), run.candidate)
  const config = join(project.path, 'report.mjs')
  const { base, profile } = inspect(project.path)
  assert.equal(profile.runner?.kind, 'cli')
  const current = project.runner
  const changed = store.configure(
    project.id,
    { ...profile, runner: { ...current, command: ['node', 'report.mjs', '--region', 'Oslo'] } },
    base,
  )
  assert.notDeepEqual(changed.runner, current)
  assert.throws(
    () =>
      store.configure(
        project.id,
        { ...profile, runner: { kind: 'cli', command: ['../evil'] } },
        base,
      ),
    /executable/,
  )
  git(project.path, 'mv', 'report.mjs', 'new-report.mjs')
  git(
    project.path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Rename entry',
  )
  assert.throws(() => store.start(run.project, 'Stale command', ''), /Missing or unsupported/)
  symlinkSync(config, join(project.path, 'link'))
  git(project.path, 'add', 'link')
  git(
    project.path,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Link',
  )
  await assert.rejects(
    snapshot(project, 'HEAD', temporary(t), new AbortController().signal),
    /regular files/,
  )
})

test('command limits, cancellation and writes stay inside the scratch directory', async (t) => {
  const root = temporary(t)
  const other = join(temporary(t), 'outside')
  const signal = new AbortController().signal
  await execute(root, ['node', '-e', "require('fs').writeFileSync('ready','ok')"], signal)
  assert.ok(existsSync(join(root, 'ready')))
  await assert.rejects(
    execute(
      root,
      ['node', '-e', `require('fs').writeFileSync(${JSON.stringify(other)},'bad')`],
      signal,
    ),
    /exited/,
  )
  assert.ok(!existsSync(other))
  await assert.rejects(
    execute(root, ['node', '-e', "console.log('x'.repeat(70000))"], signal),
    /64 KiB/,
  )
  const cancel = new AbortController()
  const pending = execute(root, ['node', '-e', 'setInterval(()=>{},1000)'], cancel.signal)
  cancel.abort()
  await assert.rejects(pending, /stopped/)
})

test('browser scenario covers both devices and rejects a broken interaction', async (t) => {
  const store = new Store(temporary(t), async () => ({
    'index.html': '<h1>Broken</h1><script>throw new Error("failed")</script>',
  }))
  const run = await example(store, 'browser')
  evidence(store, run)
  const next = fullWorkflow(store.start(run.project, run.goal, '', run.id, 'Break the form'))
  await store.execute(next)
  assert.equal(next.status, 'failed')
  assert.match(next.error!, /step 1 failed|Browser error/)
  assert.equal(run.status, 'review')
})

test('game review serves seekable recordings for each player and redirects a marked guest frame', async (t) => {
  const dir = temporary(t)
  let attached: Buffer | undefined
  const store = new Store(dir, async (p, _run, start, _signal, image) => {
    attached = readFileSync(image!)
    return {
      'style.css':
        blob(p.path, start, 'style.css').toString() + '\n#board.online .beacon{background:#ff99ee}',
    }
  })
  const run = await example(store, 'game')
  evidence(store, run)
  assert.equal(run.recording?.seed, 517)
  const png = (role: string) => readFileSync(join(dir, run.id, role + '-after.png'))
  assert.ok(!png('host').equals(png('guest')))
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  port = address.port
  const url = 'http://127.0.0.1:' + port
  const base = url + '/api/media/' + run.id + '/'
  const clip = base + 'guest-after.webm'
  const range = await fetch(clip, { headers: { Range: 'bytes=0-3' } })
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-type'), 'video/webm')
  assert.equal(Buffer.from(await range.arrayBuffer()).readUInt32BE(), 0x1a45dfa3)
  assert.equal((await fetch(clip, { headers: { Range: 'bytes=999999999-' } })).status, 416)
  assert.equal((await fetch(base + 'mobile-after.webm')).status, 404)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  await page.goto(url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.getByLabel('Player view').selectOption('guest')
  await click('Compare screenshots')
  await click('Compare')
  assert.match((await page.locator('.viewport img').last().getAttribute('src'))!, /guest-after.png/)
  await click('Play recordings')
  await click('Before')
  assert.match((await page.locator('video').getAttribute('src'))!, /guest-before.webm/)
  await click('After')
  await page.locator('video').evaluate(async (el: HTMLVideoElement) => {
    await el.play()
    el.pause()
    el.currentTime = 1
  })
  await page.waitForFunction(
    () =>
      document.querySelector('video')?.currentTime === 1 &&
      !document.querySelector('video')!.seeking,
  )
  await click('Redirect')
  await page.getByText(/Pause to attach a frame · 1.00s/).waitFor()
  await click('Attach frame')
  await page.getByRole('textbox').fill('Use pink here')
  await click('Start revision')
  // The feedback box also holds this text until the dialog closes.
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByText('Use pink here', { exact: true }).waitFor()
  const revision = store.state.runs[0]
  assert.deepEqual(revision.moment, { device: 'guest', seconds: 1 })
  assert.equal(revision.parent, run.id)
  assert.equal(attached?.readUInt32BE(16), 1280)
  assert.equal(attached?.readUInt32BE(20), 580)
  await click('View full description')
  assert.equal(
    await page.locator('dialog video').getAttribute('src'),
    '/api/media/' + run.id + '/guest-after.webm',
  )
})

test('the game must report the configured seed and role in both views', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const host = await browser.newPage()
  const guest = await browser.newPage()
  await host.setContent('<main data-seed="517" data-role="host">Ready</main>')
  const scenario = () =>
    runScenario(
      {
        id: 'relay',
        path: '',
        name: 'Relay',
        entry: 'index.html',
        editable: ['style.css'],
        visible: ['main'],
        runner: {
          kind: 'game',
          seed: 517,
          steps: [
            { role: 'host', text: 'Ready' },
            { role: 'guest', text: 'Ready' },
          ],
        },
      },
      new Map([
        ['host', host],
        ['guest', guest],
      ]),
      'after',
      '',
      new AbortController().signal,
    )
  await guest.setContent('<main data-seed="518" data-role="guest">Ready</main>')
  await assert.rejects(scenario(), /Mismatched game seed or role for guest/)
  await guest.setContent('<main data-seed="517" data-role="host">Ready</main>')
  await assert.rejects(scenario(), /Mismatched game seed or role for guest/)
})
