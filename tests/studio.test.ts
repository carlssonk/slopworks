import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../server/git.ts'
import { fixture, brief, goal } from './studio-fixture.ts'

function setup(t: TestContext, defect?: Parameters<typeof fixture>[0]) {
  const f = fixture(defect)
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  return f
}
for (const defect of ['deletion', 'keyboard'] as const)
  test(
    'Studio corrects ' + defect + ' once and returns a single verified Trail log card',
    async (t) => {
      const { start, store, leads, builds, reviews, root, repo } = setup(t, defect)
      const run = start()
      await store.execute(run)
      assert.equal(run.status, 'review', run.error)
      assert.equal(leads.length, 1)
      assert.match(leads[0], /star.onclick/)
      assert.deepEqual(run.studio?.brief, brief)
      assert.equal(builds.length, 2)
      assert.ok(builds[0].includes(JSON.stringify(run.studio?.brief)))
      assert.ok(builds[0].includes(goal))
      assert.match(builds[1], defect === 'keyboard' ? /Restore keyboard focus/ : /li:visible/)
      assert.equal(reviews.length, 2)
      assert.ok(reviews.every((prompt) => prompt.includes(goal)))
      assert.ok(
        [...leads, ...builds, ...reviews].every((prompt) => !prompt.includes('hidden-context')),
      )
      assert.equal(run.studio?.review?.verdict, 'pass')
      assert.equal(run.studio?.assignments.filter((a) => a.stage === 'baseline').length, 1)
      assert.equal(store.state.runs.length, 1)
      for (const view of ['desktop', 'mobile'])
        for (const side of ['before', 'after'])
          assert.ok(statSync(join(root, run.id, view + '-' + side + '.webm')).size)
      assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
      store.decide(run.id, 'approve', '')
      assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
    },
  )
