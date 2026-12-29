import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Store } from '../server/store.ts'
import { busy, reviewCapacity, atReviewLimit } from '../src/model.ts'
import { git } from '../server/git.ts'
import { afterApproval } from '../server/review-queue.ts'

const original = '<h1>Title</h1>\n<p>Content</p>\n<footer>Old</footer>\n'
function setup(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-independent-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'site')
  mkdirSync(repo)
  const file = join(repo, 'index.html')
  writeFileSync(file, original)
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const calls: string[] = []
  const store = new Store(root, async (_p, r) => {
    calls.push(r.id)
    return { 'index.html': original.replace('Title', r.goal) }
  })
  const p = store.add(repo)
  async function build(from: string, to: string) {
    const run = store.start(p.id, to, to, undefined, undefined, { sample: true })
    await store.execute(run, { 'index.html': original.replace(from, to) })
    assert.equal(run.status, 'review', run.error)
    return run
  }
  return { root, repo, file, store, p, build, calls }
}
async function done(store: Store) {
  const until = Date.now() + 60000
  while (store.state.runs.some(busy) && Date.now() < until) await wait(80)
  assert.ok(!store.state.runs.some(busy))
}
for (const first of [0, 1]) {
  test(
    'Independent queue rechecks and requires fresh approval in order ' + (first + 1),
    async (t) => {
      const { store, build, file, repo, calls } = setup(t)
      const title = await build('Title', 'News')
      const bottom = await build('Old', 'Today')
      assert.equal(title.base, bottom.base)
      const chosen = [title, bottom][first],
        remaining = [bottom, title][first]
      store.decide(chosen.id, 'approve', '')
      assert.equal(git(repo, 'rev-parse', 'HEAD'), chosen.candidate)
      assert.throws(() => store.decide(remaining.id, 'approve', ''))
      await done(store)
      const [updated] = store.state.runs
      assert.equal(updated.status, 'review', updated.error ?? remaining.refreshIssue)
      assert.equal(remaining.status, 'revised')
      assert.equal(updated.base, chosen.candidate)
      assert.equal(updated.parent, remaining.id)
      assert.equal(updated.afterApproval, chosen.id)
      assert.deepEqual(updated.dependsOn, [chosen.id])
      assert.ok(updated.checks?.length)
      assert.equal(git(repo, 'rev-parse', 'HEAD'), chosen.candidate)
      assert.notEqual(updated.candidate, remaining.candidate)
      assert.throws(() => store.decide(remaining.id, 'approve', ''))
      store.decide(updated.id, 'approve', '')
      assert.equal(
        readFileSync(file, 'utf8'),
        original.replace('Title', 'News').replace('Old', 'Today'),
      )
      assert.equal(calls.length, 0)
    },
  )
}

test('Conflicting updates remain visible, preserve the original evidence and do not block unrelated checks', async (t) => {
  const { store, build, file } = setup(t)
  const first = await build('Title', 'Latest')
  const conflict = await build('Title', 'Earlier')
  const third = await build('Old', 'Today')
  const evidence = conflict.candidate
  store.decide(first.id, 'approve', '')
  await done(store)
  assert.equal(conflict.status, 'review')
  assert.equal(conflict.candidate, evidence)
  assert.match(conflict.refreshIssue!, /combine changes in index.html/)
  assert.throws(() => store.decide(conflict.id, 'approve', ''), /branch has changed/)
  const updated = store.state.runs.find((r) => r.parent === third.id)!
  assert.equal(updated.status, 'review', updated.error)
  assert.equal(readFileSync(file, 'utf8'), original.replace('Title', 'Latest'))
  store.decide(conflict.id, 'reject', 'Incompatible')
  store.decide(updated.id, 'approve', '')
})
test('Pending updates survive a restart and replay the saved change without re-dispatching providers', async (t) => {
  const { store, build, root, calls, p, file } = setup(t)
  const first = await build('Old', 'Today')
  const pending = store.start(p.id, 'Morning', '')
  await store.execute(pending)
  assert.equal(pending.status, 'review', pending.error)
  assert.equal(calls.length, 1)
  const { approve } = await import('../server/git.ts')
  approve(p, first)
  first.status = 'approved'
  afterApproval(store.state, first)
  store.save()
  const reopened = new Store(root, store.builder)
  await done(reopened)
  const [refreshed] = reopened.state.runs
  assert.equal(refreshed.status, 'review', refreshed.error)
  assert.equal(refreshed.parent, pending.id)
  assert.equal(reopened.run(pending.id).status, 'revised')
  assert.ok(refreshed.checks?.length)
  assert.equal(refreshed.base, first.candidate)
  assert.equal(calls.length, 1)
  reopened.decide(refreshed.id, 'approve', '')
  assert.equal(
    readFileSync(file, 'utf8'),
    original.replace('Title', 'Morning').replace('Old', 'Today'),
  )
})
test('Manual reviews have a bounded queue and updates replace a review in place', (t) => {
  const { store, p } = setup(t)
  const run = store.start(p.id, 'First', '')
  run.status = 'review'
  store.active.delete(run.id)
  for (let i = 1; i < reviewCapacity; i++)
    store.state.runs.push({ ...run, id: crypto.randomUUID() })
  assert.throws(() => store.start(p.id, 'Excess', ''), /open review/)
  assert.equal(atReviewLimit(store.state, p.id, run.id), false)
  assert.equal(atReviewLimit(store.state, 'another project'), false)
})

test('parallel siblings isolate changes and refresh a proposal delivered after approval', async (t) => {
  const { store, p, file } = setup(t)
  store.state.parallel = 3
  const start = (goal: string) =>
    store.start(p.id, goal, '', undefined, undefined, { sample: true })
  const a = start('Headline')
  const b = start('Footer')
  const queued = start('Later')
  assert.deepEqual([a.status, b.status, queued.status], ['building', 'building', 'queued'])
  store.decide(queued.id, 'cancel', '')
  await store.execute(a, { 'index.html': original.replace('Title', 'News') })
  store.decide(a.id, 'approve', '')
  await store.execute(b, { 'index.html': original.replace('Old', 'Today') })
  await done(store)
  const updated = store.state.runs[0]
  assert.equal(updated.parent, b.id)
  assert.equal(updated.base, a.candidate)
  assert.equal(updated.status, 'review', updated.error)
  assert.equal(readFileSync(file, 'utf8'), original.replace('Title', 'News'))
  store.decide(updated.id, 'approve', '')
  assert.equal(
    readFileSync(file, 'utf8'),
    original.replace('Title', 'News').replace('Old', 'Today'),
  )
})

test('dependent work waits without a slot and uses the approved commit', async (t) => {
  const { store, p, build } = setup(t)
  const prior = await build('Title', 'Headline')
  const next = store.start(p.id, 'Footer', '', undefined, undefined, {
    sample: true,
    waitFor: prior.id,
  })
  const completed = store.execute(next, {
    'index.html': original.replace('Title', 'Headline').replace('Old', 'Today'),
  })
  assert.equal(next.status, 'queued')
  assert.equal(store.occupiedSlots, 0)
  store.decide(prior.id, 'approve', '')
  await completed
  assert.equal(next.base, prior.candidate)
  assert.equal(next.status, 'review', next.error)
  assert.deepEqual(next.dependsOn, [prior.id])
  const dependent = store.start(p.id, 'Another', '', undefined, undefined, { waitFor: next.id })
  const stopped = store.execute(dependent)
  store.decide(next.id, 'reject', 'No thanks')
  await stopped
  assert.equal(dependent.status, 'cancelled')
  assert.equal(store.occupiedSlots, 0)
})

test('two simultaneous builds use separate indexes, reviews and evidence on the same branch', async (t) => {
  const { store, p, file } = setup(t)
  store.state.parallel = 2
  const [a, b] = ['Headline', 'Footer'].map((goal) =>
    store.start(p.id, goal, '', undefined, undefined, { sample: true }),
  )
  assert.equal(store.occupiedSlots, 2)
  await Promise.all([
    store.execute(a, { 'index.html': original.replace('Title', 'News') }),
    store.execute(b, { 'index.html': original.replace('Old', 'Today') }),
  ])
  assert.equal(a.status, 'review', a.error)
  assert.equal(b.status, 'review', b.error)
  assert.equal(a.base, b.base)
  assert.notEqual(a.candidate, b.candidate)
  assert.match(a.diff!, /News/)
  assert.doesNotMatch(a.diff!, /Today/)
  assert.match(b.diff!, /Today/)
  assert.doesNotMatch(b.diff!, /News/)
  assert.equal(readFileSync(file, 'utf8'), original)
})
