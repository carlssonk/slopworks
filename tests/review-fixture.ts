import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { busy, type Run } from '../src/model.ts'

export function commit(repo: string, title: string) {
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=External author',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    title,
  )
  return git(repo, 'rev-parse', 'HEAD')
}

export function setup(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  function repository(name: string) {
    const repo = join(root, name)
    git(root, 'init', '-b', 'main', repo)
    writeFileSync(join(repo, 'index.html'), '<h1>Before</h1>\n')
    commit(repo, 'Initial version')
    return repo
  }
  const repo = repository('product')
  const p = store.add(repo)
  // Use only Git and the isolated command runner in the release tests.
  p.runner = { kind: 'cli', command: [] }
  const head = (dir = repo) => git(dir, 'rev-parse', 'HEAD')
  function branch(name = 'feature/menu', content = 'Menu', dir = repo) {
    git(dir, 'checkout', '-b', name, 'main')
    appendFileSync(join(dir, 'index.html'), '<p>' + content + '</p>\n')
    const tip = commit(dir, content)
    git(dir, 'checkout', 'main')
    return tip
  }
  async function review(ref: string, parent?: string) {
    const run = store.submit({ project: p.id, head: ref, parent })
    await finished(run)
    assert.equal(run.status, 'review', run.error)
    return run
  }
  return { root, repo, store, p, head, repository, branch, review }
}
export async function finished(run: Run) {
  const deadline = Date.now() + 15000
  while (busy(run)) {
    assert.ok(Date.now() < deadline, 'verification did not finish')
    await sleep(20)
  }
}
export async function client(t: TestContext, store: Store) {
  const rootURL = 'http://127.0.0.1:'
  let route = api(store, 0)
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => route.fetch(req) })
  t.after(() => {
    server.close()
  })
  await new Promise((resolve) => server.once('listening', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  route = api(store, port)
  const url = rootURL + port

  const run = (cwd: string, ...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [resolve('server/review-cli.ts'), ...args, '--port', String(port)],
      { cwd },
    )
  return { run, url }
}
