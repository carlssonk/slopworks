import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Tasks, type Alert } from '../server/tasks.ts'
import { Store } from '../server/store.ts'
import { connect, git } from '../server/git.ts'
import { setup, commit } from './review-fixture.ts'
import { mockAgents, waitTask } from './task-fixture.ts'

function fixture(t: TestContext) {
  const f = setup(t)
  const alerts: Alert[] = []
  const tasks = new Tasks(f.store, mockAgents(f.root), (e) => alerts.push(e))
  t.after(() => tasks.shutdown())
  const start = (text: string, options: Record<string, unknown> = {}) =>
    tasks.start({ project: f.p.id, text, agent: 'codex', ...options })
  return { ...f, tasks, start, alerts }
}

test('a task cannot mark a frame without a review or start Autopilot from feedback', async (t) => {
  const { start, store, review, branch } = fixture(t)
  const open = await review(branch())
  assert.throws(() => start('Mark this', { moment: { device: 'desktop', seconds: 1 } }))
  assert.throws(() => start('Again', { review: open.id, autopilot: { limit: 1 } }))
  assert.equal(open.changeRequest, undefined)
  assert.equal(store.state.tasks?.length ?? 0, 0)
  assert.equal(store.state.autopilots?.length ?? 0, 0)
})

test('phone tasks preserve answers and issue reviewable revisions without touching checkout', async (t) => {
  const { start, repo, tasks, store, head, alerts } = fixture(t)
  writeFileSync(join(repo, '.env'), 'PRIVATE')
  const base = commit(repo, 'Private files')
  const task = start('Ask first')
  assert.throws(
    () => tasks.update(task.id, { action: 'reply', text: 'Too soon' }),
    /already running/,
  )
  await waitTask(task, 'question')
  assert.equal(store.state.runs.length, 0)
  tasks.update(task.id, { action: 'reply', text: 'Blue' })
  await waitTask(task, 'review')
  const r = store.run(task.review!)
  assert.equal(r.task, task.id)
  assert.match(r.diff!, /Blue/)
  assert.equal(head(), base)
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.equal(git(repo, 'diff', '--name-only', base, r.candidate!), 'index.html')
  assert.equal(git(repo, 'show', r.candidate! + ':.env'), 'PRIVATE')
  tasks.update(task.id, { action: 'reply', text: 'What changed?' })
  await waitTask(task, 'answered')
  assert.equal(store.state.runs.length, 1)
  assert.equal(start('Bigger', { review: r.id }).id, task.id)
  await waitTask(task, 'review')
  const revision = store.run(task.review!)
  assert.equal(revision.parent, r.id)
  assert.equal(revision.feedback, 'Bigger')
  assert.equal(r.status, 'revised')
  assert.match(revision.diff!, /Blue[\s\S]+Bigger/)
  assert.deepEqual(
    alerts.map((a) => a.kind),
    ['question', 'review', 'answer', 'review'],
  )
  assert.equal(head(), base)
  store.decide(revision.id, { action: 'approve' })
  assert.equal(head(), revision.candidate)
  assert.equal(readFileSync(join(repo, '.env'), 'utf8'), 'PRIVATE')
})
test('Claude Code may revise an existing external submission', async (t) => {
  const { start, review, branch, store } = fixture(t)
  const first = await review(branch())
  const task = start('Adjust menu', { agent: 'claude', review: first.id })
  await waitTask(task, 'review')
  const revision = store.run(task.review!)
  assert.equal(revision.parent, first.id)
  assert.match(revision.diff!, /Menu[\s\S]+Adjust menu/)
})
test('Autopilot advances from the last verified commit and stops at the requested limit', async (t) => {
  const { start, store, head } = fixture(t)
  const base = head()
  const task = start('First', { autopilot: { limit: 3 } })
  await waitTask(task, 'review')
  assert.equal(head(), base)
  const rows = store.state.runs.slice().reverse()
  assert.deepEqual(
    rows.map((r) => r.goal),
    ['First', 'Another', 'Last'],
  )
  assert.equal(rows[1].base, rows[0].candidate)
  assert.equal(rows[2].base, rows[1].candidate)
  assert.equal(
    store.autopilot({ action: 'status', id: task.autopilot }).reason,
    'Change limit reached',
  )
  assert.throws(() => store.decide(rows[2].id, { action: 'approve' }), /first/)
  for (const r of rows) store.decide(r.id, { action: 'approve' })
  assert.equal(head(), rows[2].candidate)
})
test('stopping a task or hitting a deadline interrupts the CLI, restart never relaunches it', async (t) => {
  const { start, tasks, store, root } = fixture(t)
  const first = start('Hang')
  await sleep(120)
  tasks.update(first.id, { action: 'stop' })
  assert.equal(first.status, 'stopped')
  const next = start('Hang', { autopilot: { until: Date.now() + 450 } })
  await waitTask(next, 'stopped')
  assert.match(next.messages.at(-1)!.text, /Time limit/)
  assert.equal(store.state.runs.length, 0)
  const last = start('Hang')
  await sleep(60)
  await tasks.shutdown()
  const fresh = new Store(root)
  const bridge = new Tasks(fresh, {})
  assert.equal(fresh.state.tasks!.find((t) => t.id === last.id)!.status, 'failed')
  bridge.shutdown()
})
test('unsafe outputs and CLI failures produce no review or checkout edits', async (t) => {
  const { start, store, repo, head } = fixture(t)
  const before = head()
  for (const value of ['Escape', 'Symlink', 'Delete', 'Hidden', 'Broken', 'Fail']) {
    const task = start(value)
    await waitTask(task, 'failed')
    assert.doesNotMatch(JSON.stringify(task), /secret diagnostics/)
  }
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.equal(store.state.runs.length, 0)
  assert.equal(head(), before)
})

test('a verification error before the agent finishes handing off never strands the task', async (t) => {
  const { start, store, head, tasks } = fixture(t)
  const base = head()
  const task = start('Huge')
  await waitTask(task, 'failed')
  assert.equal(store.state.runs[0].status, 'failed')
  assert.match(task.messages.at(-1)!.text, /oversized/)
  assert.equal(task.pending, undefined)
  tasks.update(task.id, { action: 'reply', text: 'Smaller' })
  await waitTask(task, 'review')
  assert.equal(head(), base)
})
test('cancelled revision verification preserves its original review for a retry', async (t) => {
  const { start, tasks, store, review, branch } = fixture(t)
  const original = await review(branch())
  // Simulate both verification slots being occupied so cancellation is deterministic.
  store.active.set('one', new AbortController())
  store.active.set('two', new AbortController())
  const task = start('Adjust menu', { review: original.id })
  await waitTask(task, 'verifying')
  assert.equal(store.run(task.pending!).status, 'queued')
  tasks.update(task.id, { action: 'stop' })
  store.active.clear()
  assert.equal(task.status, 'stopped')
  assert.equal(original.status, 'review')
  assert.equal(task.review, original.id)
  tasks.update(task.id, { action: 'retry' })
  await waitTask(task, 'review')
  assert.equal(store.run(task.review).parent, original.id)
})
test('a linked task changes only its selected writable repository', async (t) => {
  const { p, repository, store, start, head } = fixture(t)
  const target = connect(repository('secondary'))
  target.runner = { kind: 'cli', command: [] }
  p.linked = [target]
  const before = head()
  target.readOnly = true
  assert.throws(() => start('Denied', { repository: target.id }), /writable repository/)
  target.readOnly = false
  const task = start('Improve secondary', { repository: target.id })
  await waitTask(task, 'review')
  const review = store.run(task.review!)
  assert.equal(review.repositories![0].candidate, undefined)
  assert.equal(review.repositories![1].candidate, review.candidate)
  store.decide(review.id, { action: 'approve' })
  assert.equal(head(target.path), review.candidate)
  assert.equal(head(), before)
})
test('an Autopilot question pauses until its answer and a rejection interrupts in-flight work', async (t) => {
  const { tasks, start, store } = fixture(t)
  const asked = start('Ask first', { autopilot: { limit: 1 } })
  await waitTask(asked, 'question')
  tasks.update(asked.id, { action: 'reply', text: 'Blue' })
  await waitTask(asked, 'review')
  assert.equal(
    store.autopilot({ action: 'status', id: asked.autopilot }).reason,
    'Change limit reached',
  )
  const ongoing = start('Follow', { autopilot: { continuous: true } })
  const until = Date.now() + 20000
  while (!ongoing.review || ongoing.status !== 'working') {
    assert(Date.now() < until)
    await sleep(20)
  }
  store.decide(ongoing.review, { action: 'reject', reason: 'Enough' })
  assert.equal(ongoing.status, 'stopped')
  assert.equal(ongoing.messages.at(-1)!.text, 'Change rejected')
})

test('a concurrent branch update cannot silently become the base of an agent change', async (t) => {
  const { start, repo, head, store } = fixture(t)
  const task = start('Add a heading')
  // Starting takes a synchronous pin, then awaits the asynchronous snapshot.
  writeFileSync(join(repo, 'index.html'), '<h1>Another developer</h1>')
  const moved = commit(repo, 'Other release')
  await waitTask(task, 'failed')
  assert.match(task.messages.at(-1)!.text, /changed while the agent was working/)
  assert.equal(head(), moved)
  assert.equal(store.state.runs.length, 0)
})

test('retrying after a lost response cannot start a second turn or duplicate a reply', async (t) => {
  const { start, tasks, store } = fixture(t)
  const requestId = crypto.randomUUID()
  const task = start('Ask first', { requestId })
  assert.equal(start('Ask first', { requestId }), task)
  await waitTask(task, 'question')
  const reply = { action: 'reply', text: 'Blue', requestId: crypto.randomUUID() }
  tasks.update(task.id, reply)
  tasks.update(task.id, reply)
  await waitTask(task, 'review')
  assert.equal(start('Ask first', { requestId }), task)
  assert.equal(tasks.update(task.id, reply), task)
  assert.equal(task.messages.filter((m) => m.role === 'user').length, 2)
  assert.equal(store.state.runs.length, 1)
  assert.equal(task.status, 'review')
})

test('a later terminal revision joins the same conversation without relaunching the CLI', async (t) => {
  const { start, review, branch, store } = fixture(t)
  const task = start('First version')
  await waitTask(task, 'review')
  const first = store.run(task.review!)
  const second = await review(branch('external', 'Terminal revision'), first.id)
  assert.equal(first.status, 'revised')
  assert.equal(task.review, second.id)
  assert.equal(task.messages.at(-1)?.review, second.id)
  assert.equal(second.task, task.id)
  assert.equal(task.status, 'review')
  assert.equal(store.state.runs.length, 2)
})

for (const agent of ['codex', 'claude']) {
  test(
    agent +
      ' Terminal resumes the task after a question and restart, keeping Git history and approval separate',
    async (t) => {
      const { start, repo, tasks, store, head, root, p } = fixture(t)
      assert.throws(() => start('Denied', { terminal: true }), /terminal/)
      store.state.terminalProjects = { [p.id]: p.version! }
      writeFileSync(join(repo, '.env'), 'PRIVATE')
      const base = commit(repo, 'Private files')
      const before = git(repo, 'branch', '--list')
      const task = start('Ask first', { agent })
      assert.equal(task.terminal, true)
      await waitTask(task, 'question')
      const session = store.state.taskSessions?.[task.id]
      assert.ok(session)
      const workspace = join(root, 'terminal-' + task.id)
      assert.ok(existsSync(workspace))
      await tasks.shutdown()
      const fresh = new Store(root)
      const bridge = new Tasks(fresh, mockAgents(root))
      t.after(() => bridge.shutdown())
      const resumed = bridge.update(task.id, { action: 'reply', text: 'Blue' })
      await waitTask(resumed, 'review')
      const r = fresh.run(resumed.review!)
      assert.equal(fresh.state.taskSessions?.[task.id], session)
      assert.match(r.diff!, /Draft.*Blue/)
      assert(!existsSync(workspace))
      assert.equal(git(repo, 'diff', '--name-only', base, r.candidate!), 'index.html')
      assert.equal(git(repo, 'show', r.candidate! + ':.env'), 'PRIVATE')
      assert.equal(head(), base)
      assert.equal(git(repo, 'branch', '--list'), before)
      assert.equal(git(repo, 'status', '--porcelain'), '')
      bridge.start({ project: p.id, text: 'Bigger', agent, review: r.id })
      await waitTask(resumed, 'review')
      assert.equal(fresh.state.taskSessions?.[task.id], session)
      const revision = fresh.run(resumed.review!)
      assert.equal(revision.parent, r.id)
      assert.match(revision.diff!, /Blue[\s\S]+Bigger/)
      assert.equal(head(), base)
      fresh.decide(revision.id, { action: 'approve' })
      assert.equal(head(), revision.candidate)
    },
  )
}

test('Chats inherit project permissions and respect Autopilot boundaries', async (t) => {
  const { start, p, tasks, store, head } = fixture(t)
  const base = head()
  store.state.terminalProjects = { [p.id]: p.version! }
  const task = start('First', { autopilot: { limit: 3 } })
  await waitTask(task, 'review')
  assert.equal(head(), base)
  assert.ok(store.state.taskSessions?.[task.id])
  assert.deepEqual(
    store.state.runs.map((r) => r.goal),
    ['Last', 'Another', 'First'],
  )
  assert.throws(() => start('Denied', { terminal: false }), /terminal/)
  const other = start('Ask first')
  await waitTask(other, 'question')
  assert.notEqual(store.state.taskSessions?.[other.id], store.state.taskSessions?.[task.id])
  p.version = crypto.randomUUID()
  assert.throws(() => tasks.update(other.id, { action: 'reply', text: 'Blue' }), /Allow commands/)
  assert.throws(() => start('Denied', { terminal: true }), /terminal/)
  const fresh = start('What changed?')
  assert.equal(fresh.terminal, false)
  await waitTask(fresh, 'answered')
})

test('Terminal recovers interrupted workspaces without relaunching and drops stopped drafts', async (t) => {
  const { start, tasks, store, p, root } = fixture(t)
  store.state.terminalProjects = { [p.id]: p.version! }
  const task = start('Ask first')
  await waitTask(task, 'question')
  const workspace = join(root, 'terminal-' + task.id)
  assert.ok(task.draft && existsSync(workspace))
  tasks.update(task.id, { action: 'stop' })
  assert.ok(!task.draft && !existsSync(workspace))
  await tasks.shutdown()
  mkdirSync(workspace)
  task.status = 'working'
  store.save()
  const fresh = new Store(root)
  const bridge = new Tasks(fresh, mockAgents(root))
  t.after(() => bridge.shutdown())
  const interrupted = fresh.state.tasks![0]
  assert.equal(interrupted.status, 'failed')
  assert.ok(!existsSync(workspace))
  const prior = fresh.state.taskSessions![task.id]
  bridge.update(task.id, { action: 'retry' })
  await waitTask(interrupted, 'question')
  assert.notEqual(fresh.state.taskSessions![task.id], prior)
  assert.equal(fresh.state.runs.length, 0)
})

for (const mode of ['focused', 'open-ended']) {
  for (const text of ['Add menu search', '   ']) {
    test(mode + ' Autopilot with ' + (text.trim() ? 'a request' : 'agent selection'), async (t) => {
      const { start, store, p, tasks } = fixture(t)
      if (mode === 'open-ended') store.state.terminalProjects = { [p.id]: p.version! }
      const requestId = crypto.randomUUID()
      const options = { requestId, autopilot: { mode, limit: 2 } }
      const task = start(text, options)
      assert.equal(tasks.start({ project: p.id, agent: 'codex', ...options }).id, task.id)
      await waitTask(task, 'review')
      const session = store.autopilot({ action: 'status', id: task.autopilot })
      assert.equal(session.mode, mode)
      assert.equal(session.goal, text.trim() || 'Clarify the heading')
      assert.equal(task.title, session.goal)
      assert.equal(
        session.selectionReason,
        text.trim() ? undefined : 'The page title is ambiguous.',
      )
      assert.equal(session.reason, 'Change limit reached')
      assert.deepEqual(
        store.state.runs.map((r) => r.goal),
        [mode === 'focused' ? 'Polish this feature' : 'Improve checkout', session.goal],
      )
    })
  }
}

test('blank requests are reserved for Autopilot and its mode must be recognized', (t) => {
  const { start, store } = fixture(t)
  assert.throws(() => start(' '))
  assert.throws(() => start('First', { autopilot: { mode: 'other', limit: 1 } }))
  assert.equal(store.state.autopilots?.length ?? 0, 0)
})
