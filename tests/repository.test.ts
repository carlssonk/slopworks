import { everything } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { harness, proofResponse } from './cloud-harness.ts'
import { git, blob, propose, reapply } from '../server/git.ts'
import { checkedChanges } from '../server/repository.ts'
import type { Project, Run } from '../src/model.ts'

const path = 'test/trails'
const target = { machine: 'routine', agent: 'Claude Code Cloud' }
function commit(repo: string) {
  git(repo, 'add', '-f', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Fixture')
  return git(repo, 'rev-parse', 'HEAD')
}
const scratch = () => mkdtempSync(join(tmpdir(), 'slopworks-workspace-'))
test('repository access enforces file boundaries and preserves upstream edits on refresh', (t) => {
  const dir = scratch()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-b', 'main')
  const p = {
    path: dir,
    repository: true,
    runner: { kind: 'browser' },
    entry: 'index.html',
    guidance: ['README.md'],
  } as Project
  for (const file of [
    '../foo',
    '/tmp/file',
    'bad\\file',
    '.github/action.yml',
    'lib/.env',
    'key.pem',
    'token.json',
    'AGENTS.md',
    'README.md',
    'CLAUDE.md',
    'lib/node_modules/x.js',
    'test\t.txt',
    './index.html',
  ]) {
    assert.throws(() => checkedChanges(p, { [file]: 'bad' }), /Invalid/)
  }
  assert.throws(() => checkedChanges(p, { 'index.html': null }))
  assert.throws(() => checkedChanges(p, { img: '\0' }))
  assert.throws(() =>
    checkedChanges(p, Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i, 'x']))),
  )
  writeFileSync(join(dir, 'old.txt'), 'old')
  writeFileSync(join(dir, 'unrelated'), 'one')
  const base = commit(dir)
  const prior = {
    base,
    id: crypto.randomUUID(),
    goal: 'rename',
    checks: ['test'],
    repository: true,
  } as Run
  prior.candidate = propose(p, prior, base, { 'old.txt': null, 'new.txt': 'old' })
  prior.diff = git(dir, 'diff', '--no-renames', base, prior.candidate)
  writeFileSync(join(dir, 'unrelated'), 'two')
  assert.deepEqual(reapply(p, prior, commit(dir)), { 'new.txt': 'old', 'old.txt': null })
  writeFileSync(join(dir, 'old.txt'), 'new')
  assert.throws(() => reapply(p, prior, commit(dir)), /Could not combine/)
})

for (const native of [true, false])
  test(
    native
      ? 'Tested Claude routines receive the whole repository by default and publish after review'
      : 'Legacy Claude repository builder receives a filtered runnable snapshot and publishes only the reviewed delta',
    async (t) => {
      const h = await harness(true)
      t.after(h.close)
      const tmp = scratch()
      t.after(() => rmSync(tmp, { recursive: true, force: true }))
      mkdirSync(join(h.repo, '.github'))
      for (const file of ['.env', '.github/ci.yml', 'old.txt', 'secret.pem'])
        writeFileSync(join(h.repo, file), 'fixture')
      writeFileSync(join(h.repo, 'check.js'), 'console.log("ready")')
      commit(h.repo)
      git(h.repo, 'push', h.remote, 'main')
      const scan = await h.api('projects/inspect', { path })
      if (native) {
        await h.api('claude', { action: 'test' })
        const { id, secret } = h.fires.shift()!
        for (const step of ['claim', 'complete']) {
          const response = await fetch(h.url + '/jobs/personal/' + step, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Slopworks-Task': secret },
            body: JSON.stringify(
              step === 'claim'
                ? { id, workspaceVersion: 1 }
                : { id, edits: { 'connection.txt': 'connected' } },
            ),
          })
          assert.equal(response.status, 200)
        }
        assert.equal((await h.state()).claude?.test?.native, true)
      }
      const p = await h.api('projects', {
        path,
        profile: native
          ? { ...scan.profile, agentChecks: true }
          : { ...scan.profile, repository: true, editable: [] },
        base: scan.base,
      })
      const objective = {
        project: p.id,
        goal: 'Highlight newly logged hikes',
        criteria: '',
        layers: everything,
      }
      await h.api('settings', { timeout: 10, target })
      await h.api('runs', objective)
      let stopped = false
      const worker = h
        .work()
        .catch((e: Error) => e)
        .finally(() => {
          stopped = true
        })
      for (const i of [0, 1, 2, 3]) {
        for (let n = 0; n < 240 && !stopped && !h.fires[i]; n++) await sleep(100)
        if (!h.fires[i])
          assert.fail((await h.state()).runs[0].error ?? 'Expected a Claude task ' + i)
        const { id, secret } = h.fires[i]
        const send = async (step: string, body: object = {}, status = 200) => {
          const response = await fetch(h.url + '/jobs/personal/' + step, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Slopworks-Task': secret },
            body: JSON.stringify({ id, ...body }),
          })
          if (response.status !== status)
            assert.fail(step + ' ' + response.status + ' ' + (await response.text()).slice(0, 200))
          return response
        }
        const { packet } = await (await send('claim', { workspaceVersion: 1 })).json()
        if (i !== 1) {
          assert.equal(packet.workspace, undefined)
          await send('workspace', {}, 400)
          await send('complete', { edits: proofResponse(packet.prompt) })
          continue
        }
        assert.equal(packet.workspace, true)
        assert.match(packet.prompt, /Highlight newly logged hikes/)
        const archive = await send('workspace')
        execFileSync('tar', ['-xzf', '-', '-C', tmp], {
          input: Buffer.from(await archive.arrayBuffer()),
        })
        assert.equal(existsSync(join(tmp, '.git')), native)
        if (native) {
          assert.equal(git(tmp, 'rev-parse', 'HEAD'), scan.base)
          assert.equal(git(tmp, 'rev-parse', 'HEAD^'), git(h.repo, 'rev-parse', 'HEAD^'))
          assert.equal(git(tmp, 'remote'), '')
          assert.equal(git(tmp, 'status', '--porcelain'), '')
        }
        for (const name of ['.github', '.env', 'secret.pem'])
          assert.equal(existsSync(join(tmp, name)), native)
        assert.equal(
          execFileSync(process.execPath, ['check.js'], { cwd: tmp }).toString().trim(),
          'ready',
        )
        const edits = {
          'index.html':
            readFileSync(join(tmp, 'index.html'), 'utf8') +
            '\n<link rel="stylesheet" href="theme/style.css">',
          'theme/style.css': 'li:first-child{background:#d6edca;padding:20px}',
          'old.txt': null,
          'new.txt': readFileSync(join(tmp, 'old.txt'), 'utf8'),
        }
        mkdirSync(join(tmp, 'theme'))
        writeFileSync(join(tmp, 'theme/style.css'), edits['theme/style.css'])
        writeFileSync(join(tmp, 'index.html'), edits['index.html'])
        const browser = await chromium.launch()
        try {
          const page = await browser.newPage()
          await page.goto(pathToFileURL(join(tmp, 'index.html')).href)
          await page.locator('input').fill('Test')
          await page.locator('button').click()
          assert.equal(
            await page
              .locator('li:first-child')
              .evaluate((el) => getComputedStyle(el).backgroundColor),
            'rgb(214, 237, 202)',
          )
          assert.ok((await page.screenshot()).length > 1000)
        } finally {
          await browser.close()
        }
        const report = {
          commands: ['node check.js → ready'],
          observation: 'New hike highlighted in browser.',
        }
        await send('complete', { edits }, 400)
        if (!native) await send('complete', { edits: { '.github/deploy.yml': 'bad' }, report }, 400)
        else await send('complete', { edits: { '../invalid': 'bad' }, report }, 400)
        await send('complete', {
          edits,
          report,
          proposal: native ? { claim: 'Invalid check', extra: true } : undefined,
        })
        await send('workspace', {}, 403)
        assert.equal(
          await h.media.head('handoffs/' + h.jobs[0].job + '/workspace-build.tar.gz'),
          null,
        )
      }
      assert.equal(await worker, undefined)
      const [run] = (await h.state()).runs
      assert.equal(run.status, 'review', run.error)
      assert.equal(run.builderReport?.observation, 'New hike highlighted in browser.')
      if (native) {
        assert.equal(run.proposal, undefined)
        assert.equal(
          run.verification?.observations.find((row) => row.label === 'Optional agent check')?.after
            ?.status,
          'skipped',
        )
      }
      assert.ok(run.feature?.requirements.length)
      assert.match(run.diff!, /deleted file mode/)
      assert.equal(h.head(), run.base)
      await h.api('runs/' + run.id, { action: 'approve' })
      await h.work()
      assert.equal(h.head(), run.candidate)
      assert.equal(blob(h.remote, h.head(), 'new.txt').toString(), 'fixture')
      assert.equal(blob(h.remote, h.head(), '.env').toString(), 'fixture')
      assert.throws(() => blob(h.remote, h.head(), 'old.txt'))
    },
  )

test('older Claude prompts and cancellation revoke repository downloads and clear temporary archives', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const scan = await h.api('projects/inspect', { path })
  // Static verification cannot require the list item that only the JS form creates.
  const profile = {
    ...scan.profile,
    repository: true,
    editable: [],
    runner: undefined,
    visible: ['h1', 'form'],
  }
  const { id: project } = await h.api('projects', { path, profile, base: scan.base })
  await h.api('settings', { timeout: 10, target })
  for (const i of [0, 1]) {
    const run = await h.api('runs', { project, goal: 'Change CSS', criteria: '' })
    const worker = h.work().catch((e: Error) => e)
    for (let n = 0; n < 100 && !h.fires[i]; n++) await sleep(100)
    if (!h.fires[i]) assert.fail((await h.state()).runs[0].error ?? 'Expected a Claude task ' + i)
    const { id, secret } = h.fires[i]
    const send = async (step: string, version?: number) =>
      (
        await fetch(h.url + '/jobs/personal/' + step, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Slopworks-Task': secret },
          body: JSON.stringify({ id, workspaceVersion: version }),
        })
      ).status
    const archive = 'handoffs/' + h.jobs[i].job + '/workspace-build.tar.gz'
    assert.ok(await h.media.head(archive))
    assert.equal(await send('workspace'), 400)
    if (!i) {
      assert.equal(await send('claim'), 400)
      assert.match((await h.state()).runs[0].error!, /Update the saved Claude task prompt/)
    } else {
      assert.equal(await send('claim', 1), 200)
      await h.api('runs/' + run.id, { action: 'cancel' })
    }
    assert.equal(await send('workspace'), 403)
    assert.equal(await h.media.head(archive), null)
    assert.ok((await worker) instanceof Error)
  }
})
