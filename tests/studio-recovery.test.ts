import { defaults } from '../src/team.ts'
import { editTeam } from '../server/team.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { reserveCorrection } from '../server/studio-contract.ts'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'
import { fixture, brief, goal } from './studio-fixture.ts'

function setup(t: TestContext, defect?: Parameters<typeof fixture>[0]) {
  const f = fixture(defect)
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  return f
}
test('Atlas rejects malformed or out-of-scope briefs before building', async (t) => {
  for (const raw of ['{', JSON.stringify({ ...brief, files: ['private.txt'] })]) {
    const { store, start, builder, builds } = setup(t)
    builder.ask = async () => raw
    const run = start()
    await store.execute(run)
    assert.equal(run.status, 'failed')
    assert.match(run.error!, /Atlas · brief/)
    assert.equal(builds.length, 0)
  }
})
test('Studio blocks unauthorized builder writes and unsupported connections', async (t) => {
  const { store, start, builder, repo } = setup(t)
  store.state.localReviewer = 'Claude Code'
  assert.throws(start, /same connection/)
  delete store.state.localReviewer
  store.builder = Object.assign(async () => ({ 'private.txt': 'changed' }), { ask: builder.ask })
  const run = start()
  await store.execute(run)
  assert.match(run.error!, /Invalid edit/)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
  assert.equal(store.active.size, 0)
})
test('Stopping Mika cancels the baseline and discards a late response', async (t) => {
  const { store, start, builder } = setup(t)
  let notify!: () => void, finish!: (value: Record<string, string>) => void
  const ready = new Promise<void>((resolve) => {
    notify = resolve
  })
  const edits = new Promise<Record<string, string>>((resolve) => {
    finish = resolve
  })
  store.builder = Object.assign(
    async () => {
      notify()
      return edits
    },
    { ask: builder.ask },
  )
  const run = start()
  const done = store.execute(run)
  await ready
  await assert.rejects(store.execute(run), /already dispatched/)
  store.decide(run.id, 'cancel', '')
  finish({ 'index.html': 'late response' })
  await done
  assert.equal(run.status, 'cancelled')
  assert.equal(store.active.size, 0)
  assert.ok(!run.candidate)
  assert.ok(run.studio?.assignments.every((a) => a.ended))
})
test('A second failed check blocks approval and retries cannot replenish the correction', async (t) => {
  const { store, start, builds } = setup(t, 'persistent')
  const run = start()
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.equal(builds.length, 2)
  assert.match(run.error!, /missing a visible h1/)
  assert.throws(() => store.decide(run.id, 'approve', ''))
  const next = store.start(run.project, goal, '', undefined, undefined, { retry: { run } })
  await store.execute(next)
  assert.equal(next.status, 'failed')
  assert.equal(builds.length, 2)
  assert.deepEqual(next.studio?.correction, run.studio?.correction)
  assert.throws(() => store.decide(run.id, 'retry', ''), /latest Studio/)
})
test('Invalid Scout evidence is incomplete and retry restores the exact candidate', async (t) => {
  const { store, start, builder, leads, builds } = setup(t)
  const ask = builder.ask!
  let invalid = true
  builder.ask = async (prompt, signal) => {
    if (invalid && prompt.startsWith('Scout'))
      return JSON.stringify({
        verdict: 'changes',
        findings: [{ file: 'private.txt', note: 'unsupported' }],
        unexamined: 'CSS',
      })
    return ask(prompt, signal)
  }
  const run = start()
  await store.execute(run)
  assert.match(run.error!, /Scout · review/)
  assert.equal(run.status, 'failed')
  assert.ok(run.saved)
  assert.equal(run.studio?.review?.verdict, 'incomplete')
  assert.ok(!run.checks)
  store.state.team = editTeam(store.state, {
    role: 'Scout',
    profile: { ...defaults.Scout, name: 'Piper' },
  })
  invalid = false
  const next = store.start(run.project, goal, '', undefined, undefined, { retry: { run } })
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(next.candidate, run.candidate)
  assert.equal(next.studio?.team?.Scout.name, 'Scout')
  assert.equal(leads.length, 1)
  assert.equal(builds.length, 1)
  assert.equal(next.studio?.correction, undefined)
  const previous = JSON.stringify(next)
  const redirect = store.start(run.project, goal, '', next.id, 'Keep logging', {
    region: { device: 'mobile', x: 2, y: 2, width: 55, height: 45 },
  })
  assert.equal(redirect.studio?.team?.Scout.name, 'Piper')
  builder.ask = async () => '{'
  await store.execute(redirect)
  assert.equal(redirect.status, 'failed')
  assert.equal(JSON.stringify(next), previous)
})
test('The same Trail log fixture still defaults to Solo', async (t) => {
  const { store, p, leads, reviews } = setup(t)
  const run = store.start(p.id, goal, '')
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.studio, undefined)
  assert.equal(leads.length + reviews.length, 0)
})

test('Scout and visual defects share one reservation, including after reload', (t) => {
  const { start, store } = setup(t)
  const run = start()
  const studio = run.studio!
  studio.review = {
    verdict: 'changes',
    findings: [{ file: 'index.html', note: 'Restore keyboard focus' }],
    unexamined: 'Screen reader',
  }
  run.candidate = 'abc'
  studio.reviewedSha = run.candidate
  run.autoVisualRepair = true
  const pass = { status: 'pass', note: 'OK' } as const
  run.visual = {
    status: 'complete',
    assessment: {
      objective: pass,
      regressions: pass,
      evidence: pass,
      design: {
        status: 'concern',
        note: 'Never forward arbitrary visual feedback',
        defect: { kind: 'overlap', view: 'mobile', zone: 'top', confidence: 'high' },
      },
    },
  }
  assert.equal(reserveCorrection({ ...run, refresh: true }, undefined, true), false)
  assert.equal(reserveCorrection({ ...run, rerecord: true }, undefined, true), false)
  assert.equal(reserveCorrection({ ...run, candidate: 'different' }, undefined, true), false)
  assert.ok(reserveCorrection(run, undefined, true))
  assert.match(run.repairReason!, /Restore keyboard focus/)
  assert.match(run.repairReason!, /mobile top · overlap/)
  assert.doesNotMatch(run.repairReason!, /arbitrary/)
  store.save()
  const copy = new Store(store.dir, store.builder).run(run.id)
  assert.equal(copy.status, 'failed')
  assert.equal(copy.repairReason, undefined)
  assert.equal(reserveCorrection(copy, 'another failure', true), false)
})
