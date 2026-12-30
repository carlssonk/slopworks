import { checksFailed } from '../src/verification.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness } from './cloud-harness.ts'
import type { Builder } from '../server/builder.ts'
import { blob } from '../server/git.ts'

test('Hosted owner proof is fixed before generation, saved only on publication and catches regression', async (t) => {
  const h = await harness()
  t.after(h.close)
  const p = await h.api('projects', { path: 'test/trails' })
  const goal = 'Fix blank entries and explain that a name is required'
  const project = p.id
  const proof = {
    kind: 'browser',
    cases: [
      {
        field: 'input',
        value: '   ',
        click: 'button',
        result: 'Enter name',
        preserve: 'li:last-child',
      },
      { field: 'input', value: 'Pine Lake', click: 'button', result: 'Pine Lake' },
    ],
  }
  const base = h.head()
  await h.api('runs', { project, goal, criteria: '', proof, defect: true })
  let html = ''
  const build: Builder = async (p, run, start) => {
    assert.deepEqual(run.proof, proof)
    html = blob(p.path, start, 'index.html').toString()
    return {
      'index.html': html.replace(
        'event.preventDefault()',
        `event.preventDefault()
      if (!document.querySelector('input').value.trim()) {
        const warning=document.createElement('p')
        warning.textContent='Enter name'
        event.target.after(warning)
        return
      }`,
      ),
    }
  }
  build.ask = async () => {
    throw Error('A fixed owner proof must not be replanned.')
  }
  await h.work(undefined, build)
  const state = await h.state()
  const run = state.runs[0]
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.usage?.calls, 1)
  assert.match(run.checks!.join(' '), /Neighboring examples passed/)
  assert.match(run.checks!.join(' '), /Defect reproduced/)
  assert.equal(h.head(), base)
  await h.api('runs/' + run.id, { action: 'approve', saveCheck: true })
  assert.equal((await h.state()).projects[0].regressions?.length ?? 0, 0)
  await h.work()
  assert.equal(h.head(), run.candidate)
  assert.equal((await h.state()).projects[0].regressions?.[0].source, run.id)
  await h.api('runs', {
    project,
    goal: 'Adjust the title and preserve entry feedback',
    criteria: '',
    proof: { kind: 'browser', cases: [proof.cases[1]] },
  })
  await h.work(undefined, async () => ({
    'index.html': html.replace('Trail log</h1>', 'Logbook</h1>'),
  }))
  const latest = (await h.state()).runs[0]
  assert.equal(latest.status, 'review', latest.error)
  assert.equal(checksFailed(latest.verification), true)
  assert.match(JSON.stringify(latest.verification), /Saved regression/)
  await assert.rejects(
    h.api('runs/' + latest.id, { action: 'approve', saveCheck: true }),
    /did not pass/,
  )
  assert.equal(h.head(), run.candidate)
})
