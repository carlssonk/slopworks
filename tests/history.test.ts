import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Store } from '../server/store.ts'
import { restoreHistory } from '../server/history.ts'
import { api } from '../server/api.ts'
import { git, propose, blob } from '../server/git.ts'
import { read } from '../cloud/database.ts'
import { evidenceKey } from '../cloud/protocol.ts'
import type { State, Run } from '../src/model.ts'
import { fixture } from './autonomy-fixture.ts'
import { harness } from './cloud-harness.ts'

const archived = (id: string): Run => ({
  id,
  project: 'p',
  branch: 'main',
  base: 'a'.repeat(40),
  candidate: 'c'.repeat(40),
  checks: ['Passed'],
  provider: 'Codex',
  time: 1,
  goal: 'Change color',
  criteria: '',
  revision: 1,
  status: 'review',
})

test('Upgrading an existing local review keeps its verified Git ref and a one-time backup', (t) => {
  const { root, store, p, repo, builder, create } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const before = git(repo, 'rev-parse', 'HEAD')
  const choice = store.start(p.id, 'Adjust renderer', '')
  choice.candidate = propose(p, choice, before, {
    'weather.js': blob(repo, before, 'weather.js').toString() + '\n// Verified\n',
  })
  choice.status = 'review'
  choice.checks = ['Weather caption visible']
  store.active.clear()
  const group = {
    ...choice,
    id: crypto.randomUUID(),
    candidate: undefined,
    checks: undefined,
    explore: { options: [{ ...choice, direction: 'Raise contrast' }] },
  }
  store.state.runs = [group]
  create({ when: 'available' })
  const plan = store.autonomy.data.plans[0]
  Object.assign(plan, { strategies: ['split'], team: {} })
  Object.assign(store.state, { team: {}, reviewLimit: 1 })
  store.save()
  const upgraded = new Store(root, builder)
  const backup = join(root, 'history-before-upgrade.json')
  assert.ok(existsSync(backup))
  const prior = readFileSync(backup, 'utf8')
  assert.match(prior, /Raise contrast/)
  assert.equal(upgraded.state.runs.length, 1)
  assert.equal(upgraded.run(choice.id).historyNote, 'Raise contrast')
  assert.equal(upgraded.autonomy.data.plans[0].enabled, false)
  assert.match(upgraded.autonomy.data.plans[0].pauseReason!, /retired/)
  assert.deepEqual(upgraded.autonomy.data.plans[0].projects, plan.projects)
  assert.ok(!('team' in upgraded.state))
  assert.ok(!('reviewLimit' in upgraded.state))
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before)
  assert.throws(() => upgraded.decide(group.id, 'approve', ''))
  upgraded.decide(choice.id, 'approve', '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), choice.candidate)
  const reopened = new Store(root, builder)
  assert.equal(reopened.run(choice.id).status, 'approved')
  assert.equal(readFileSync(backup, 'utf8'), prior)
})

test('An upgrade cannot promote incomplete, stale or unreviewed output to a review', () => {
  const ready = archived('kept')
  const completed = { reviewedSha: ready.candidate, review: { verdict: 'pass' } }
  const runs = [
    { ...ready, studio: completed },
    { ...archived('stale'), studio: { ...completed, reviewedSha: ready.base } },
    {
      ...archived('unverified'),
      studio: {
        ...completed,
        split: { integrated: ready.candidate, plan: { parts: [{ state: 'ready' }] } },
      },
    },
    { ...archived('interrupted'), status: 'building', studio: completed },
    { ...archived('pending'), reviewer: { machine: 'old', agent: 'Codex' }, studio: completed },
    { ...archived('missing'), explore: { options: [{ ...archived('wrong'), base: 'another' }] } },
  ]
  const state = { runs, projects: [], timeout: 5 } as State
  restoreHistory(state)
  assert.deepEqual(
    state.runs.filter((r) => r.status === 'review').map((r) => r.id),
    ['kept'],
  )
  assert.ok(state.runs.slice(1).every((r) => r.status === 'failed' && !!r.error))
  assert.equal(
    evidenceKey(state.runs[0], 'desktop-after.png'),
    'kept/' + ready.candidate + '/desktop-after.png',
  )
  assert.equal(restoreHistory(state).changed, false)
})

test('Hosted history restores separate records once, reconnects decisions and only clears retired jobs', async (t) => {
  const h = await harness()
  t.after(h.close)
  const group = {
    ...archived('old'),
    status: 'approved',
    explore: { options: [{ id: 'one' }, { id: 'two' }], chosen: 'two' },
    followup: { status: 'kept', time: 4, note: 'Good color' },
  }
  const running = { ...archived('other'), status: 'building', dependsOn: ['old'] }
  const records = {
    'run:old': group,
    'option:one': archived('one'),
    'option:two': archived('two'),
    'run:other': running,
    job: { id: 'gone', run: 'one', role: 'build' },
    moreJobs: [{ id: 'active', run: 'other', role: 'build' }],
    'memory:p': { version: 1, dismissed: ['old/one'], rules: [] },
    'preferences:p': { version: 1, rules: [{ id: 'id', text: 'Good color', source: 'old/hue' }] },
  }
  await h.db.batch(
    Object.entries(records).map(([k, v]) =>
      h.db.prepare('INSERT INTO records VALUES (?,?)').bind(k, JSON.stringify(v)),
    ),
  )
  const { state, save } = await read(h.db)
  assert.deepEqual(
    state.jobs.map((j) => j.id),
    ['active'],
  )
  assert.equal(state.runs.find((r) => r.id === 'one')?.status, 'rejected')
  assert.equal(state.runs.find((r) => r.id === 'two')?.status, 'approved')
  assert.deepEqual(state.runs.find((r) => r.id === 'two')?.followup, group.followup)
  assert.deepEqual(state.runs.find((r) => r.id === 'other')?.dependsOn, ['two'])
  assert.deepEqual(state.memory?.p.dismissed, ['two/one'])
  assert.equal(state.preferences?.p.rules[0].source, 'two/hue')
  await save()
  const { state: stored } = await read(h.db)
  assert.deepEqual(stored.runs.map((r) => r.id).sort(), ['one', 'other', 'two'])
  assert.deepEqual(
    stored.jobs.map((j) => j.id),
    ['active'],
  )
})

test('Retired work requests are rejected without starting a local or hosted build', async (t) => {
  const { store, root, p } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = api(store, 4317)
  const host = '127.0.0.1:4317'
  const headers = { host, origin: 'http://' + host, 'content-type': 'application/json' }
  const h = await harness()
  t.after(h.close)
  const project = await h.api('projects', { path: 'test/trails' })
  for (const mode of ['solo', 'studio', 'split', 'explore']) {
    const input = { project: p.id, goal: 'test', mode }
    assert.equal(
      (await app.request('/api/runs', { method: 'POST', headers, body: JSON.stringify(input) }))
        .status,
      400,
    )
    assert.equal((await h.request('runs', { ...input, project: project.id })).status, 400)
  }
  assert.equal(store.state.runs.length, 0)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal(h.jobs.length, 0)
})
