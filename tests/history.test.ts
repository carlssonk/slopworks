import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Store } from '../server/store.ts'
import { restoreHistory } from '../server/history.ts'
import { api } from '../server/api.ts'
import { fixtureBranch } from '../server/examples.ts'
import { git, blob, diff } from '../server/git.ts'
import { read } from '../cloud/database.ts'
import { evidenceKey } from '../cloud/protocol.ts'
import type { State, Run } from '../src/model.ts'
import { fixture } from './trail-fixture.ts'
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
  const { root, store, repo, draft } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const before = git(repo, 'rev-parse', 'HEAD')
  const choice = draft('Adjust renderer')
  choice.candidate = git(
    repo,
    'rev-parse',
    fixtureBranch(
      repo,
      'index.html',
      blob(repo, before, 'index.html').toString() + '<!--Verified-->',
      choice.goal,
    ),
  )
  choice.refNamespace = 'refs/slopworks/'
  git(repo, 'update-ref', choice.refNamespace + choice.id, choice.candidate)
  choice.diff = diff(repo, before, choice.candidate)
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
  delete store.state.projects[0].releaseBranch
  Object.assign(store.state, {
    team: {},
    reviewLimit: 1,
    autonomy: { plans: [{ id: 'p', enabled: true }], sessions: [] },
  })
  store.save()
  const upgraded = new Store(root)
  const backup = join(root, 'history-before-review-only.json')
  assert.ok(existsSync(backup))
  const prior = readFileSync(backup, 'utf8')
  assert.match(prior, /Raise contrast/)
  assert.equal(upgraded.state.runs.length, 1)
  assert.equal(upgraded.state.projects[0].releaseBranch, 'main')
  assert.equal(upgraded.run(choice.id).historyNote, 'Raise contrast')
  const old = JSON.parse(readFileSync(upgraded.file, 'utf8'))
  assert.equal(old.autonomy.plans[0].enabled, false)
  assert.match(old.autonomy.plans[0].pauseReason, /retired/)
  assert.ok(!('team' in upgraded.state))
  assert.ok(!('reviewLimit' in upgraded.state))
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before)
  assert.throws(() => upgraded.decide(group.id, { action: 'approve' }))
  upgraded.decide(choice.id, { action: 'approve' })
  assert.equal(git(repo, 'rev-parse', 'HEAD'), choice.candidate)
  const reopened = new Store(root)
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
  const running = { ...archived('other'), status: 'verifying', imported: true, dependsOn: ['old'] }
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
  assert.deepEqual(
    Reflect.get(
      state.runs.find((r) => r.id === 'two')!,
      'followup',
    ),
    group.followup,
  )
  assert.deepEqual(
    Reflect.get(
      state.runs.find((r) => r.id === 'other')!,
      'dependsOn',
    ),
    ['two'],
  )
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
      404,
    )
    assert.equal((await h.request('runs', { ...input, project: project.id })).status, 404)
  }
  assert.equal(store.state.runs.length, 0)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal(h.jobs.length, 0)
})
