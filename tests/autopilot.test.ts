import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { client, commit, setup, finished } from './review-fixture.ts'
import { connect, git } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { progress } from '../src/autopilot.ts'
import { stopTime } from '../server/autopilot-cli.ts'

function flight(t: TestContext) {
  const fixture = setup(t)
  const { root, repo, p, store } = fixture
  const tree = join(root, 'author')
  git(repo, 'worktree', 'add', '--detach', tree)
  const target = { project: p.id, repository: p.id }
  const start = { action: 'start', goal: 'Allow menu search', ...target }
  function change(label: string) {
    appendFileSync(join(tree, 'index.html'), '<p>' + label + '</p>\n')
    return commit(tree, label)
  }
  function status() {
    return progress(store.state, store.state.autopilots![0])
  }
  return { ...fixture, tree, target, change, status, start }
}

test('the agent builds, recommends and repeats until capped, leaving separate incremental reviews in approval order', async (t) => {
  const { tree, store, head, change } = flight(t)
  const base = head()
  const { run, url } = await client(t, store)
  const cli = async (...args: string[]) => JSON.parse((await run(tree, ...args, '--json')).stdout)
  const pilot = await cli(
    'autopilot',
    'start',
    'Allow menu search',
    '--limit',
    '3',
    '--minutes',
    '20',
  )
  assert.equal(pilot.base, base)
  assert.equal(pilot.phase, 'build')
  assert.equal(pilot.task, 'Allow menu search')
  assert.match(pilot.next, /slopworks push --autopilot/)
  const push = () => cli('push', '--autopilot', pilot.id)
  const a = change('Enable search')
  const [first, retry] = await Promise.all([push(), push()])
  assert.equal(first.id, retry.id)
  assert.equal(first.url, url + '/#' + first.id)
  assert.equal(first.candidate, a)
  assert.equal(first.autopilot.phase, 'recommend')
  assert.equal(first.autopilot.completed, 1)
  const tasks = ['Show empty results', 'Add keyboard shortcuts']
  const next = await cli('autopilot', 'next', first.url, ...tasks)
  assert.deepEqual(next, await cli('autopilot', 'next', first.id, ...tasks))
  assert.equal(next.task, tasks[0])
  assert.equal(next.base, a)
  assert.deepEqual(store.run(first.id).autopilot?.suggestions, tasks)
  assert.equal((await push()).id, first.id)
  const b = change('Explain empty results')
  const second = await push()
  assert.equal(second.base, a)
  assert.equal(second.title, tasks[0])
  assert.equal(store.run(second.id).commitCount, 1)
  assert.doesNotMatch(store.run(second.id).diff!, /^\+.*Enable search/m)
  assert.match(store.run(second.id).diff!, /^\+.*Explain empty results/m)
  assert.equal(head(), base)
  assert.throws(() => store.decide(second.id, { action: 'approve' }), /Approve change 1 first/)
  store.decide(first.id, { action: 'approve' })
  assert.equal(head(), a)
  await cli('autopilot', 'next', second.id, tasks[1])
  const c = change('Keyboard support')
  const third = await push()
  assert.equal(third.base, b)
  assert.equal(third.candidate, c)
  assert.equal(third.autopilot.phase, 'stopped')
  assert.equal(third.autopilot.reason, 'Change limit reached')
  assert.equal(third.autopilot.completed, 3)
  assert.equal((await cli('autopilot', 'status', pilot.id)).phase, 'stopped')
  assert.equal((await push()).id, third.id)
  change('Excess work')
  await assert.rejects(run(tree, 'push', '--autopilot', pilot.id), /Change limit reached/)
  await assert.rejects(run(tree, 'autopilot', 'next', third.id, 'Do more'), /Change limit reached/)
  assert.equal(store.state.runs.length, 3)
  assert.equal(head(), a)
  store.decide(second.id, { action: 'approve' })
  assert.equal(head(), b)
  store.decide(third.id, { action: 'approve' })
  assert.equal(head(), c)
})

test('Autopilot requires an explicit bound and enforces a deadline even after a restart', (t) => {
  const { start, store, root, target, change, status } = flight(t)
  assert.throws(() => store.autopilot(start), /Choose a change limit/)
  assert.throws(() => store.autopilot({ ...start, limit: 0 }))
  assert.throws(
    () => store.autopilot({ ...start, limit: 1, continuous: true }),
    /cannot have a limit/,
  )
  assert.throws(() => store.autopilot({ ...start, until: Date.now() - 1 }), /future/)
  assert.throws(() => stopTime('2', '12:00'), /Choose/)
  assert.throws(() => stopTime(undefined, 'noon'), /HH:MM/)
  assert.throws(() => stopTime('0'), /positive/)
  const until = Date.now() + 60000
  assert.equal(stopTime(undefined, new Date(until).toISOString()), until)
  const p = store.autopilot({ ...start, until })
  assert.throws(() => store.autopilot({ ...start, limit: 2 }), /already active/)
  assert.equal(status().phase, 'build')
  const first = store.state.autopilots![0]
  assert.equal(progress(store.state, first, until - 1).phase, 'build')
  assert.equal(progress(store.state, first, until).phase, 'stopped')
  first.until = Date.now() - 1
  store.save()
  const after = new Store(root)
  assert.throws(
    () => after.pushAutopilot(p.id, { ...target, head: change('Too late') }),
    /Time limit reached/,
  )
  assert.equal(after.state.runs.length, 0)
})

test('recommendations are ordered and scoped to the latest reviewed step, and manual stop preserves work', async (t) => {
  const { tree, store, root, start, target, change, status, head, p } = flight(t)
  const base = head()
  const pilot = store.autopilot({ ...start, continuous: true })
  const push = { ...target, head: change('Step one') }
  assert.throws(() => store.pushAutopilot(pilot.id, { ...push, project: 'other' }), /worktree/)
  assert.throws(() => store.pushAutopilot(pilot.id, { ...push, repository: 'other' }), /worktree/)
  const first = store.pushAutopilot(pilot.id, push)
  const pick = { action: 'next', review: first.id, suggestions: ['Improve results'] }
  assert.throws(() => store.autopilot(pick), /verify/)
  await finished(first)
  const secondHead = change('Step two')
  assert.throws(() => store.pushAutopilot(pilot.id, { ...target, head: secondHead }), /recommend/)
  assert.throws(() => store.autopilot({ ...pick, suggestions: ['Allow menu search'] }), /distinct/)
  assert.throws(
    () => store.autopilot({ ...pick, suggestions: ['Duplicate', 'duplicate'] }),
    /distinct/,
  )
  assert.throws(() => store.autopilot({ ...pick, suggestions: [] }))
  assert.throws(() => store.autopilot({ ...pick, suggestions: ['a', 'b', 'c', 'd'] }))
  assert.equal(store.autopilot(pick).task, 'Improve results')
  assert.equal(status().completed, 1)
  const after = new Store(root)
  assert.equal(progress(after.state, after.state.autopilots![0]).task, 'Improve results')
  const second = after.pushAutopilot(pilot.id, { ...target, head: secondHead })
  await finished(second)
  assert.throws(() => after.autopilot({ ...pick, suggestions: ['Other'] }), /latest/)
  const { run } = await client(t, after)
  const stopped = JSON.parse((await run(tree, 'autopilot', 'stop', pilot.id, '--json')).stdout)
  assert.equal(stopped.reason, 'Stopped by user')
  assert.throws(() => after.autopilot({ ...pick, review: second.id }), /Stopped/)
  assert.equal(after.run(first.id).status, 'review')
  assert.equal(after.run(second.id).status, 'review')
  assert.equal(head(), base)
  assert.equal(after.project(p.id).id, p.id)
})

test('feedback, rejection, failed verification and a moved base cannot silently start more work', async (t) => {
  const { tree, store, repo, start, target, change, status } = flight(t)
  const pilot = store.autopilot({ ...start, limit: 5 })
  const run = store.pushAutopilot(pilot.id, { ...target, head: change('First') })
  await finished(run)
  store.autopilot({ action: 'next', review: run.id, suggestions: ['Refine'] })
  const child = store.pushAutopilot(pilot.id, { ...target, head: change('Second') })
  await finished(child)
  store.decide(run.id, { action: 'feedback', reason: 'Adjust it' })
  assert.equal(status().reason, 'Changes requested')
  store.decide(run.id, { action: 'reject' })
  assert.equal(status().reason, 'Change rejected')
  assert.throws(() => store.decide(child.id, { action: 'approve' }), /previous change/)
  assert.throws(
    () => store.pushAutopilot(pilot.id, { ...target, head: change('Stale') }),
    /rejected/,
  )
  const newSession = store.autopilot({ ...start, limit: 3 })
  writeFileSync(join(tree, '.env'), 'placeholder')
  const failed = store.pushAutopilot(newSession.id, {
    ...target,
    head: commit(tree, 'Outside scope'),
  })
  await finished(failed)
  assert.equal(failed.status, 'failed')
  assert.equal(status().reason, 'Verification failed')
  const moved = store.autopilot({ ...start, limit: 4 })
  appendFileSync(join(repo, 'index.html'), 'Another developer')
  commit(repo, 'Other')
  assert.throws(
    () => store.pushAutopilot(moved.id, { ...target, head: change('After drift') }),
    /release branch moved/,
  )
  assert.match(store.autopilot({ action: 'status', id: moved.id }).reason!, /release branch moved/)
})

test('Autopilot pins linked dependencies and accepts only its own releases', async (t) => {
  const { p, repository, root, store, head } = setup(t)
  const linked = repository('second')
  const second = connect(linked)
  second.runner = { kind: 'cli', command: [] }
  p.linked = [second]
  const original = head()
  const tree = join(root, 'second-worktree')
  git(linked, 'worktree', 'add', '--detach', tree)
  const { run } = await client(t, store)
  const cli = async (...args: string[]) => JSON.parse((await run(tree, ...args, '--json')).stdout)
  const session = await cli('autopilot', 'start', 'Make labels clear', '--continuous')
  assert.equal(session.repository, second.id)
  async function push(title: string) {
    appendFileSync(join(tree, 'index.html'), title + '\n')
    commit(tree, title)
    const result = await cli('push', '--autopilot', session.id)
    return store.run(result.id)
  }
  const first = await push('Rename heading')
  assert.equal(first.repositories?.[0].candidate, undefined)
  await cli('autopilot', 'next', first.id, 'Clarify links')
  const followup = await push('Rename links')
  assert.equal(followup.repositories?.[1].base, first.candidate)
  assert.equal(followup.repositories?.[0].base, original)
  store.decide(first.id, { action: 'approve' })
  store.decide(followup.id, { action: 'approve' })
  assert.equal(head(linked), followup.candidate)
  assert.equal(head(), original)
  assert.equal((await cli('autopilot', 'status', session.id)).phase, 'recommend')
  appendFileSync(join(p.path, 'index.html'), 'Another developer')
  commit(p.path, 'Dependency change')
  const stopped = await cli('autopilot', 'next', followup.id, 'Check other pages')
  assert.equal(stopped.phase, 'stopped')
  assert.match(stopped.reason, /release branch moved/)
  assert.equal(followup.autopilot?.suggestions, undefined)
})

test('manual stop during verification keeps accepted evidence and forbids any follow-up', async (t) => {
  const { store, start, target, change } = flight(t)
  const pilot = store.autopilot({ ...start, limit: 10 })
  const first = store.pushAutopilot(pilot.id, { ...target, head: change('Pending') })
  const stopped = store.autopilot({ action: 'stop', id: pilot.id })
  assert.equal(stopped.phase, 'stopped')
  await finished(first)
  assert.equal(first.status, 'review')
  assert.throws(
    () => store.autopilot({ action: 'next', review: first.id, suggestions: ['More'] }),
    /Stopped by user/,
  )
  const after = new Store(store.dir)
  assert.equal(after.autopilot({ action: 'status', id: pilot.id }).reason, 'Stopped by user')
  assert.equal(after.state.runs.length, 1)
})

test('CLI records the first choice once, remembers it on resume and uses the selected scope', async (t) => {
  const { store, tree, root, target, change } = flight(t)
  const { run } = await client(t, store)
  const cli = async (...args: string[]) =>
    JSON.parse((await run(tree, 'autopilot', ...args, '--json')).stdout)
  await assert.rejects(
    run(tree, 'autopilot', 'start', '--mode', 'other', '--limit', '2'),
    /Use --mode/,
  )
  for (const mode of ['focused', 'open-ended']) {
    const pilot = await cli('start', '--mode', mode, '--limit', '2')
    assert.equal(pilot.phase, 'choose')
    assert.match(pilot.next, /autopilot choose/)
    assert.equal(pilot.completed, 0)
    assert.throws(() => store.pushAutopilot(pilot.id, { ...target, head: change(mode) }), /choose/)
    const args = ['choose', pilot.id, 'Add search', 'Long menus are hard to scan']
    const chosen = await cli(...args)
    assert.deepEqual(await cli(...args), chosen)
    await assert.rejects(
      run(tree, 'autopilot', 'choose', pilot.id, 'Other', 'Change scope'),
      /build/,
    )
    assert.equal(chosen.task, 'Add search')
    assert.equal(chosen.base, pilot.base)
    const resumed = new Store(root).autopilot({ action: 'status', id: pilot.id })
    assert.equal(resumed.mode, mode)
    assert.equal(resumed.goal, chosen.task)
    assert.equal(resumed.selectionReason, args[3])
    const first = store.pushAutopilot(pilot.id, { ...target, head: change('Search') })
    await finished(first)
    assert.equal(first.goal, chosen.task)
    const status = await cli('status', pilot.id)
    assert.equal(status.completed, 1)
    assert.match(
      status.next,
      mode === 'focused' ? /within the original feature/ : /across the project/,
    )
    await cli('stop', pilot.id)
  }
})
