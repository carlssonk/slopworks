import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { read } from '../cloud/database.ts'
import { harness } from './cloud-harness.ts'

test('local server recovers from a hard stop, excludes a second process and cleans up on hangup', async (t) => {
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
  assert.equal(competitor.status, 1)
  assert.match(competitor.stderr.toString(), /Slopworks is already using/)
  assert.doesNotMatch(competitor.stderr.toString(), /at lockRunner/)
  assert.equal(readFileSync(pid, 'utf8'), String(second.pid))
  second.kill('SIGHUP')
  await once(second, 'exit')
  assert.ok(!existsSync(pid))
})

test('a duplicate dev launch reuses only the server that owns the requested data directory', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-reuse-'))
  const other = mkdtempSync(join(tmpdir(), 'slopworks-legacy-'))
  t.after(() => {
    for (const root of [dir, other]) rmSync(root, { recursive: true, force: true })
  })
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  assert.ok(address && typeof address !== 'string')
  listener.close()
  await once(listener, 'close')
  const env = { ...process.env, SLOPWORKS_DATA: dir, PORT: String(address.port) }
  const args = ['--import', 'tsx', 'server/main.ts']
  writeFileSync(
    join(dir, 'state.json'),
    JSON.stringify({ projects: [{ id: 'p' }], runs: [], timeout: 5 }),
  )
  const server = spawn(process.execPath, args, { env })
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill('SIGTERM')
      await once(server, 'exit')
    }
  })
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server exited before listening.')
    }),
  ])
  const pid = join(dir, 'runner.pid')
  const duplicate = spawnSync(process.execPath, [...args, '--dev'], {
    env,
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.equal(duplicate.status, 0, duplicate.stderr)
  assert.ok(duplicate.stdout.includes('already running at http://127.0.0.1:' + address.port))
  assert.doesNotMatch(duplicate.stdout, /building client/)
  assert.equal(readFileSync(pid, 'utf8'), String(server.pid))

  // An older Slopworks process may have just a PID file and no SQLite lock.
  const legacy = join(other, 'runner.pid')
  writeFileSync(legacy, String(process.pid))
  const different = spawnSync(process.execPath, [...args, '--dev'], {
    env: { ...env, SLOPWORKS_DATA: other },
    encoding: 'utf8',
    timeout: 10000,
  })
  assert.equal(different.status, 1)
  assert.match(different.stderr, /Slopworks is already using/)
  assert.ok(different.stderr.includes('PID ' + process.pid))
  assert.equal(readFileSync(legacy, 'utf8'), String(process.pid))
  assert.ok(!existsSync(join(other, 'state.json')))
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
