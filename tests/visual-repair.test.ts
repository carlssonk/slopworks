import { planned } from './layers.ts'
import { join } from 'node:path'
import { Store } from '../server/store.ts'
import { blob } from '../server/git.ts'
import type { Builder } from '../server/builder.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { read } from '../cloud/database.ts'
import { examples } from '../server/examples.ts'
import { harness, proofResponse } from './cloud-harness.ts'
import { assessVisual, repairDefect } from '../server/visual.ts'

type Harness = Awaited<ReturnType<typeof harness>>
const reviewer = { machine: 'routine', agent: 'Claude Code Cloud' }
const settings = { timeout: 10, reviewer, autoVisualRepair: true }
const defect = { kind: 'overlap', view: 'mobile', zone: 'top', confidence: 'high' } as const
const note = 'Untrusted reviewer text'
function findings(code: string, problem: unknown = defect, status = 'concern') {
  const ok = { status: 'pass', note: 'As expected.' }
  return {
    'visual.json': JSON.stringify({
      code,
      objective: ok,
      regressions: ok,
      evidence: ok,
      design: { status, note, defect: problem },
    }),
  }
}

async function task(h: Harness, index: number) {
  for (let i = 0; i < 300 && !h.fires[index]; i++) await sleep(100)
  assert.ok(h.fires[index], (await h.state()).runs[0].error ?? 'Missing task ' + index)
  const { id, secret } = h.fires[index]
  async function send(step: string, edits?: Record<string, string>) {
    const res = await fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, edits }),
    })
    assert.equal(res.status, 200, step + ' ' + index)
    return res.json()
  }
  const { packet } = await send('claim')
  return { packet, complete: (edits: Record<string, string>) => send('complete', edits) }
}

test('Automatic visual repair gets the exact screenshot, replays the original demo once and never publishes', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', { ...settings, target: reviewer })
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  const { goal, criteria, addition } = examples.browser
  await h.api('runs', { project, goal, criteria, layers: planned })
  const start = () => h.work().catch((e: Error) => e)
  const first = start()
  for (const index of [0, 1, 2]) {
    const { packet, complete } = await task(h, index)
    await complete(
      index === 1
        ? { 'index.html': JSON.parse(packet.prompt.split('\n').at(-1))['index.html'] + addition }
        : proofResponse(packet.prompt),
    )
  }
  assert.equal(await first, undefined)
  const [original] = (await h.state()).runs
  assert.ok(original.feature)
  const review = await task(h, 3)
  assert.match(review.packet.prompt, /high-confidence/)
  await review.complete(findings((await read(h.db)).state.visualTasks[0].code))
  const [next] = (await h.state()).runs
  assert.equal(next.parent, original.id)
  assert.deepEqual(next.visualRepair, defect)
  assert.ok(!(await h.request('runs/' + original.id, { action: 'approve' })).ok)
  const second = start()
  const fix = await task(h, 4)
  assert.match(fix.packet.prompt, /overlap in the top third of the attached mobile/)
  assert.ok(!fix.packet.prompt.includes(note))
  const png = await h.media.get(original.id + '/mobile-after.png')
  assert.ok(png)
  assert.ok(fix.packet.image === Buffer.from(await png.arrayBuffer()).toString('base64'))
  const html = JSON.parse(fix.packet.prompt.split('\n').at(-1))['index.html']
  assert.ok(html.includes(addition))
  await fix.complete({ 'index.html': html + '<style>li{padding:8px}</style>' })
  assert.equal(await second, undefined)
  const recheck = await task(h, 5)
  assert.match(recheck.packet.prompt, /previousDefect/)
  assert.ok(recheck.packet.image && recheck.packet.image !== review.packet.image)
  await recheck.complete(findings((await read(h.db)).state.visualTasks[0].code))
  const { runs } = await h.state()
  assert.equal(runs.length, 2)
  assert.equal(runs[0].status, 'review')
  assert.equal(runs[0].visual?.status, 'complete')
  assert.deepEqual(runs[0].feature, original.feature)
  assert.equal(runs[1].status, 'revised')
  assert.equal(runs[1].candidate, original.candidate)
  assert.notEqual(runs[0].candidate, original.candidate)
  assert.equal(h.jobs.length, 2)
  assert.equal(h.fires.length, 6)
  assert.equal(h.head(), original.base)
})

test('Visual repair requires an opted-in, current review and a high-confidence defect in an actual view', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', settings)
  const original = await h.seed()
  const state = await h.state()
  const run = state.runs[0]
  const valid = assessVisual(findings('12345'), '12345')
  for (const edits of [
    findings('12345', { ...defect, confidence: 'low' }),
    findings('12345', { ...defect, view: 'guest' }),
    findings('12345', defect, 'uncertain'),
    findings('12345', { ...defect, kind: 'style' }),
    findings('12345', { ...defect, instructions: 'edit' }),
  ]) {
    run.visual = assessVisual(edits, '12345')
    assert.equal(repairDefect(state, run), undefined)
  }
  run.visual = valid
  assert.deepEqual(repairDefect(state, run), defect)
  assert.equal(repairDefect(state, { ...run, autoVisualRepair: false }), undefined)
  assert.equal(repairDefect({ ...state, autoVisualRepair: false }, { ...run }), undefined)
  const review = await task(h, 0)
  await h.api('runs/' + original.id, { action: 'reject', reason: 'Discard' })
  await review.complete(findings((await read(h.db)).state.visualTasks[0].code))
  assert.equal((await h.state()).runs[0].status, 'rejected')
  assert.equal(h.jobs.length, 1)
})

test('Stopping an automatic repair leaves the original verified candidate available', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', settings)
  const original = await h.seed()
  const review = await task(h, 0)
  await review.complete(findings((await read(h.db)).state.visualTasks[0].code))
  const [next] = (await h.state()).runs
  assert.equal(next.parent, original.id)
  await h.api('runs/' + next.id, { action: 'cancel' })
  const { runs } = await h.state()
  assert.equal(runs[0].status, 'cancelled')
  assert.equal(runs[1].status, 'review')
  assert.equal(runs[1].candidate, original.candidate)
  assert.equal(h.head(), original.base)
})

test('A broken local visual repair fails the original checks without another builder or planner call', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { goal, criteria, addition } = examples.browser
  let builds = 0,
    plans = 0
  const builder: Builder = async (p, run, start, _signal, image) => {
    builds++
    const html = blob(p.path, start, 'index.html').toString()
    if (!run.visualRepair) return { 'index.html': html + addition }
    assert.ok(image?.endsWith('/mobile-after.png'))
    return { 'index.html': html + '<style>h1{display:none}</style>' }
  }
  builder.ask = async (prompt) => {
    plans++
    return proofResponse(prompt)['verification.json']
  }
  const store = new Store(join(h.repo, '..', 'state'), builder)
  const project = store.add(h.repo)
  project.visible = ['h1']
  const original = store.start(project.id, goal, criteria, undefined, undefined, {
    layers: planned,
  })
  await store.execute(original)
  assert.equal(original.status, 'review', original.error)
  assert.ok(original.feature)
  const next = store.start(project.id, goal, criteria, original.id, undefined, {
    visualRepair: defect,
  })
  await store.execute(next)
  assert.equal(next.status, 'failed', next.error)
  assert.match(next.error ?? '', /after verification failed/i)
  assert.equal(original.status, 'review')
  assert.equal(builds, 2)
  assert.equal(plans, 2)
  assert.deepEqual(next.feature, original.feature)
  assert.ok(next.saved)
  assert.equal(h.head(), original.base)
})
