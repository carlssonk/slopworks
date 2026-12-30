import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { read } from '../cloud/database.ts'
import { pollJob } from '../cloud/jobs.ts'
import { harness } from './cloud-harness.ts'

test('runner recovers from a hard stop, excludes a second process and cleans up on hangup', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-lock-'))
  const pid = join(dir, 'runner.pid')
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({ projects: [{ id: 'p' }], runs: [], timeout: 5 }),
  )
  const args = ['--import', 'tsx', 'server/main.ts']
  const env = { ...process.env, SLOPWORKS_DATA: dir, PORT: '0' }
  const children: ReturnType<typeof spawn>[] = []
  t.after(async () => {
    for (const child of children)
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
        await once(child, 'exit')
      }
    rmSync(dir, { recursive: true, force: true })
  })
  async function start() {
    const child = spawn(process.execPath, args, { env })
    children.push(child)
    let error = ''
    child.stderr.on('data', (data) => (error += data))
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error(error)
      }),
    ])
    assert.equal(readFileSync(pid, 'utf8'), String(child.pid))
    return child
  }
  const first = await start()
  first.kill('SIGKILL')
  await once(first, 'exit')
  assert.ok(existsSync(pid))
  const second = await start()
  const competitor = spawnSync(process.execPath, args, { env, timeout: 10000 })
  assert.match(competitor.stderr.toString(), /already has a runner/)
  assert.equal(readFileSync(pid, 'utf8'), String(second.pid))
  second.kill('SIGHUP')
  await once(second, 'exit')
  assert.ok(!existsSync(pid))
})

test('version compaction rejects stale writes even after intervening versions disappear', async (t) => {
  const h = await harness()
  t.after(h.close)
  const stale = await read(h.db)
  for (let n = 0; n < 4; n++) {
    const current = await read(h.db)
    current.state.timeout = 10 + n
    await current.save()
  }
  assert.equal(await h.db.prepare('SELECT count(*) AS n FROM versions').first('n'), 1)
  await assert.rejects(stale.save, /Review changed/)
  assert.equal((await read(h.db)).state.timeout, 13)
})

test('lost submission responses deduplicate and failed refreshes close the accepted task', async (t) => {
  const h = await harness()
  t.after(h.close)
  await h.api('projects', { path: 'test/trails' })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  let attempts = 0
  let refreshes = 0
  await page.route(h.url + '/**', async (route) => {
    const req = route.request()
    if (attempts === 2 && req.url().endsWith('/api/state')) {
      refreshes++
      return route.fulfill({ status: 503, body: 'Unavailable' })
    }
    const response = await route.fetch({
      headers: { ...req.headers(), 'cf-access-jwt-assertion': h.jwt },
    })
    if (req.url().endsWith('/api/runs') && ++attempts === 1) return route.abort()
    await route.fulfill({ response })
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.goto(h.url)
  await click('New task')
  await page.locator('textarea:visible').first().fill('Update the title')
  await click('Start task')
  await page.getByText('Failed to fetch', { exact: false }).first().waitFor()
  await click('Start task')
  await page.getByText(/feed will refresh when reconnected/).waitFor()
  assert.ok(refreshes)
  assert.equal(await page.getByRole('button', { name: 'Start task' }).count(), 0)
  assert.equal((await h.state()).runs.length, 1)
  assert.equal(h.jobs.length, 1)
})

test('fast polls require a claimed, authorized, unexpired job and defer ready edits', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  await h.api('runs', { project, goal: 'Change the title' })
  const id = h.jobs[0].job
  assert.equal(await pollJob(h.db, id, 'active', 'build'), undefined)
  await h.db
    .prepare(
      "UPDATE records SET value=json_set(value,'$.claimed',json('true'),'$.handoff','waiting') WHERE key='job'",
    )
    .run()
  assert.equal(await pollJob(h.db, id, 'active', 'build'), 200)
  assert.equal(await pollJob(h.db, id, 'edits', 'build'), 204)
  assert.equal(await pollJob(h.db, id, 'active', 'publish'), 409)
  await h.db
    .prepare(
      "UPDATE records SET value=json_set(value,'$.handoff','ready','$.response','saved') WHERE key='job'",
    )
    .run()
  assert.equal(await pollJob(h.db, id, 'edits', 'build'), undefined)
  await h.db
    .prepare("UPDATE records SET value=json_set(value,'$.deadline',0) WHERE key='job'")
    .run()
  assert.equal(await pollJob(h.db, id, 'active', 'build'), undefined)
})
