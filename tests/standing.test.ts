import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../server/git.ts'
import { fixture, fix, goal } from './autonomy-fixture.ts'

function setup(t: TestContext) {
  const f = fixture()
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  const { p, store } = f
  const settings = {
    id: crypto.randomUUID(),
    goal,
    connection: 'External agent',
    projects: [{ id: p.id, version: p.version ?? p.id }],
    minutes: 12,
    when: 'now',
    zone: 'Europe/Stockholm',
    at: '',
  }
  const create = (input: object = settings) =>
    store.autonomy.control({ action: 'create', settings: input })
  return { ...f, settings, create }
}

test('A goal inherits permissions and owner guidance, verifies one proposal and leaves the branch alone', async (t) => {
  const { repo, p, store, prompts, create } = setup(t)
  writeFileSync(join(repo, 'README.md'), 'Documented weather behavior')
  writeFileSync(join(repo, 'design.ts'), '// Approved design context')
  writeFileSync(join(repo, 'secret.ts'), '// Private unrelated file')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Guidance')
  p.contextFiles = ['design.ts']
  p.guidance = ['README.md']
  p.wildcard = {
    principles: ['Respect saved selections'],
    goals: ['Communicate the selected weather'],
  }
  store.state.preferences = {
    [p.id]: { version: 1, rules: [{ id: 'one', text: 'Always show a caption' }] },
  }
  const head = git(repo, 'rev-parse', 'HEAD')
  create()
  const plan = store.autonomy.data.plans[0]
  assert.deepEqual(plan.projects[0].files, p.editable)
  assert.notEqual(plan.projects[0].files, p.editable)
  assert.equal(plan.minutes, 12)
  await store.autonomy.tick()
  const session = store.autonomy.data.sessions[0]
  const [run] = store.state.runs
  assert.equal(run?.status, 'review', run?.error ?? session.findings[0].note)
  assert.equal(session.objectives, 1)
  assert.equal(session.calls, 3)
  assert.equal(run.feature?.requirements[0].label, fix.test)
  assert.ok(run.checks?.length)
  assert.equal(run.autonomy, session.id)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head)
  for (const prompt of prompts.slice(0, 2)) {
    assert.match(prompt, /Respect saved selections/)
    assert.match(prompt, /Always show a caption/)
    assert.match(prompt, /Approved design context/)
    assert.match(prompt, /Documented weather behavior/)
    assert.doesNotMatch(prompt, /Private unrelated file|Allowed strategies|Atlas|Scout/)
  }
})

test('Schedules cannot change the approved scope or select a retired workflow', async (t) => {
  const { store, settings, p, create, prompts } = setup(t)
  assert.throws(
    () => create({ ...settings, projects: [{ id: p.id, version: 'wrong' }] }),
    /permissions changed/,
  )
  assert.throws(() =>
    create({ ...settings, projects: [{ ...settings.projects[0], files: ['private.ts'] }] }),
  )
  assert.throws(() => create({ ...settings, strategies: ['studio'] }))
  assert.throws(
    () => create({ ...settings, projects: [...settings.projects, ...settings.projects] }),
    /once/,
  )
  create()
  p.version = crypto.randomUUID()
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].findings[0].note, /permissions changed/)
  assert.equal(prompts.length, 0)
})
