import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'

test('mobile review receives agent pushes and revisions without importing, then merges only on approval', async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-screen-'))
  const repo = join(root, 'menu')
  mkdirSync(repo)
  const store = new Store(root)
  const appErrors: string[] = []
  let route = api(store, 0)
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => route.fetch(req) })
  t.after(() => {
    server.close()
    for (const c of store.active.values()) c.abort()
    rmSync(root, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  route = api(store, address.port)
  const url = 'http://127.0.0.1:' + address.port
  const tree = join(root, 'author')
  const cli = (...args: string[]) =>
    promisify(execFile)(process.execPath, [resolve('server/review-cli.ts'), ...args], { cwd: tree })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.on('pageerror', (e) => appErrors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') appErrors.push(e.text())
  })
  page.setDefaultTimeout(15000)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  const click = (name: string) => button(name).click()
  function change(dir: string, label: string) {
    writeFileSync(join(dir, 'index.html'), '<title>Menu</title><h1>' + label + '</h1>')
    git(dir, 'add', '.')
    git(dir, '-c', 'user.name=Author', '-c', 'user.email=author@example.com', 'commit', '-m', label)
    return git(dir, 'rev-parse', 'HEAD')
  }
  git(repo, 'init', '-b', 'main')
  const base = change(repo, 'Menu')
  git(repo, 'worktree', 'add', '-b', 'menu/options', tree)
  const v1 = change(tree, 'New options')
  await page.goto(url)
  await click('Connect project')
  await page.getByLabel('Repository path').fill(repo)
  await click('Inspect project')
  await page
    .getByRole('dialog', { name: 'Review project' })
    .getByRole('button', { name: 'Connect project' })
    .click()
  await page.getByText('Project saved').waitFor()
  await click('Import change')
  await page.getByLabel('Branch or commit').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: /^Review feed/ }).click()
  await page.getByText('All caught up').waitFor()
  const link = (await cli('push', '--port', String(address.port))).stdout.trim()
  await button('Feedback').waitFor()
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  assert.equal(store.state.runs[0].candidate, v1)
  assert.equal(await button('Mobile').getAttribute('aria-pressed'), 'true')
  for (const name of ['New task', 'Chat', 'Agents', 'Ideas', 'Autopilot', 'Insights'])
    assert.equal(await button(name).count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('Feedback')
  await click('Mark a region on the screenshot')
  await page.getByLabel('What should change?').fill('Keep the original heading')
  await click('Save feedback')
  const image = page.getByAltText('Feedback attachment')
  await image.waitFor()
  assert.equal(
    await image.evaluate(async (el) => {
      const img = el as HTMLImageElement
      await img.decode()
      return img.naturalWidth
    }),
    390,
  )
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('Download PNG').click(),
  ])
  assert.match(download.suggestedFilename(), /\.png$/)
  await click('Copy feedback')
  await button('Copied').waitFor()
  const note = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(note.includes(v1))
  assert.ok(note.includes('Keep the original heading'))
  assert.ok(note.includes('mobile screenshot'))
  assert.ok(
    note.includes(
      'slopworks push --revision ' + store.state.runs[0].id + ' --wait --port ' + address.port,
    ),
  )
  assert.equal(store.state.runs.length, 1)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  const feedback = JSON.parse((await cli('feedback', link)).stdout)
  assert.equal(feedback.feedback.text, 'Keep the original heading')
  assert.equal(feedback.media, url + '/api/media/' + feedback.id + '/mobile-after.png')
  assert.ok((await fetch(feedback.media)).ok)
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  const v2 = change(tree, 'Menu with options')
  await cli('push', '--revision', link, '--wait')
  await button('Previous revision').waitFor()
  assert.equal(store.state.runs[0].candidate, v2)
  const latest = store.state.runs[0]
  const dir = join(root, latest.id)
  for (const side of ['before', 'after'])
    copyFileSync(join(dir, 'mobile-' + side + '.png'), join(dir, 'scene-mobile-' + side + '.png'))
  writeFileSync(
    join(dir, 'scenes.json'),
    JSON.stringify({
      base,
      candidate: v2,
      scenes: [{ id: 'mobile', label: 'Detail', width: 390, height: 844, video: false }],
    }),
  )
  await page.reload()
  const camera = page.getByLabel('Comparison view')
  assert.equal(await camera.inputValue(), 'mobile')
  await camera.selectOption('app:mobile')
  await page.getByAltText(/^after · mobile · v2/).waitFor()
  await camera.selectOption('mobile')
  await page.getByAltText('Detail · after').waitFor()
  await click('Previous revision')
  assert.equal(await button('Approve').count(), 0)
  assert.equal(await camera.count(), 0)
  await click('Next revision')
  assert.equal(await camera.inputValue(), 'mobile')
  await click('View diff')
  await page.getByText('Diff · v2').waitFor()
  const branchHead = '**/api/runs/*/head'
  await page.route(branchHead, (route) => route.fulfill({ json: { head: v1 } }), { times: 1 })
  await click('Approve')
  const moved = page.getByRole('dialog', { name: 'Branch changed' })
  await moved.waitFor()
  assert.equal(await button('Merge locally').count(), 0)
  assert.ok((await moved.innerText()).includes(v1.slice(0, 8)))
  await moved.getByRole('button', { name: 'Close', exact: true }).click()
  await click('Approve')
  await button('Merge locally').waitFor()
  await page.getByText('All 2 commits').waitFor()
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  await click('Merge locally')
  await page.getByText('Merged locally').waitFor()
  assert.equal(git(repo, 'rev-parse', 'HEAD'), v2)
  assert.deepEqual(
    store.state.runs.map((r) => r.status),
    ['approved', 'revised'],
  )
  await click('Activity')
  await page.getByText('Approved', { exact: true }).waitFor()
  assert.deepEqual(appErrors, [])
})
