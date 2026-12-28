import { defaults } from '../src/team.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { harness, proofResponse } from './cloud-harness.ts'
import { read } from '../cloud/database.ts'
import { listen, post, type Info } from '../runner/client.ts'
import { examples } from '../server/examples.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const routine = { agent: 'Claude Code Cloud', machine: 'routine' }
const path = 'test/trails'
const brief = {
  scope: 'Highlight the most recent entry',
  files: ['index.html'],
  constraints: 'Keep earlier hikes',
  risks: 'Contrast',
  requirements: [{ label: 'Highlight visible', interactive: false }],
}
const goal = examples.browser.goal
const objective = (project: string) => ({ project, goal, criteria: '', mode: 'studio' })
const reply = (object: object) => ({ 'verification.json': JSON.stringify([object]) })
const verdict = (issue = false) =>
  reply({
    verdict: issue ? 'changes' : 'pass',
    findings: issue ? [{ file: 'index.html', note: 'Increase contrast on the newest entry.' }] : [],
    unexamined: 'Keyboard navigation',
  })
type Harness = Awaited<ReturnType<typeof harness>>
async function connect(h: Harness) {
  const info: Info = { name: 'Mac', slots: 1, agents: ['Codex', 'Claude Code'] }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const target = { machine: (await h.state()).machines![0].id, agent: 'Codex' }
  return { connection: { url: h.url, secret }, target, info }
}
test('Paired Studio holds its slot through review, corrects once and publishes only the final SHA', async (t) => {
  const h = await harness()
  const { connection, target, info } = await connect(h)
  const ctrl = new AbortController()
  const stages: string[] = []
  let reviews = 0
  const listener = listen(
    connection,
    info,
    ctrl.signal,
    async (agent, packet) => {
      const { prompt } = packet
      assert.equal(agent, prompt.startsWith('Wren') ? 'Claude Code' : 'Codex')
      assert.equal(prompt.includes('Check forms for keyboard traps.'), prompt.startsWith('Wren'))
      if (prompt.startsWith('Atlas')) {
        stages.push('Atlas')
        return reply(brief)
      }
      if (prompt.startsWith('Wren')) {
        stages.push('Scout')
        assert.ok(prompt.includes(goal))
        reviews++
        return verdict(true)
      }
      if (packet.editable[0] === 'verification.json') {
        stages.push('demo')
        return proofResponse(prompt)
      }
      assert.match(prompt, /Keep earlier hikes/)
      const html = JSON.parse(prompt.split('\n').at(-1)!)['index.html']
      if (reviews) {
        assert.match(prompt, /Increase contrast/)
        stages.push('repair')
        return { 'index.html': html + '<style>li{color:black}</style>' }
      }
      stages.push('build')
      return { 'index.html': html + examples.browser.addition }
    },
    80,
  )
  t.after(async () => {
    ctrl.abort()
    await listener
    await h.close()
  })
  const p = await h.api('projects', { path })
  await assert.rejects(h.api('runs', objective(p.id)), /Studio needs/)
  await h.api('settings', { timeout: 5, target, parallel: 2 })
  const profile = {
    ...defaults.Scout,
    name: 'Wren',
    instructions: 'Check forms for keyboard traps.',
    connection: target.machine + '/Claude Code',
  }
  await assert.rejects(
    h.api('team', { role: 'Scout', profile: { ...profile, connection: 'routine' } }),
    /compatible/,
  )
  await h.api('team', { role: 'Scout', profile })
  assert.deepEqual((await h.state()).team?.Scout, profile)
  const base = h.head()
  const { id } = await h.api('runs', objective(p.id))
  const work = h.work()
  for (let n = 0; n < 150 && !stages.includes('build'); n++) await sleep(100)
  await h.api('team', { role: 'Scout', profile: defaults.Scout })
  const other = await h.api('projects', { path: 'test/second' })
  const queued = await h.api('runs', objective(other.id))
  assert.equal(queued.status, 'queued')
  await h.api('runs/' + queued.id, { action: 'cancel' })
  await work
  assert.deepEqual(stages, ['Atlas', 'build', 'demo', 'Scout', 'repair', 'Scout'])
  const run = (await h.state()).runs.find((r) => r.id === id)!
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.studio?.review?.verdict, 'changes')
  assert.deepEqual(run.studio.team?.Scout, profile)
  assert.equal(run.studio.connections?.Scout, 'Claude Code · Mac')
  assert.equal((await h.state()).team?.Scout.name, 'Scout')
  assert.equal(run.studio?.reviewedSha, run.candidate)
  assert.equal(run.studio?.assignments.filter((a) => a.stage === 'correct').length, 1)
  assert.equal(run.studio?.assignments.filter((a) => a.stage === 'baseline').length, 1)
  assert.ok(run.studio?.ended)
  assert.ok(run.studio?.correction)
  assert.notEqual(run.candidate, run.studio.correction.sha)
  assert.equal(h.head(), base)
  assert.ok(await h.media.head(id + '/' + run.candidate + '/desktop-after.png'))
  assert.ok(!(await h.media.head(id + '/' + run.studio.correction.sha + '/desktop-after.png')))
  assert.equal((await h.request('media/' + id + '/mobile-after.webm')).status, 200)
  await h.api('runs/' + id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), run.candidate)
})

async function task(h: Harness, index: number) {
  for (let i = 0; i < 500 && !h.fires[index]; i++) {
    if (i % 20 === 0) {
      const run = (await h.state()).runs[0]
      if (run.status === 'failed') assert.fail(run.error)
    }
    await sleep(100)
  }
  assert.ok(h.fires[index], 'Expected routine ' + index)
  const { id, secret } = h.fires[index]
  const send = (step: string, data: object = {}) =>
    fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...data }),
    })
  const claim = await send('claim', { workspaceVersion: 1 })
  assert.equal(claim.status, 200)
  const { packet, stage } = await claim.json()
  const complete = async (edits: object, report?: object) => {
    const response = await send('complete', { edits, report })
    assert.equal(response.status, 200, await response.text())
  }
  return { id, packet, send, complete, stage }
}
test('Existing Claude routine handles filtered Studio builds, blocks early approval and discards late visual replies', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const scan = await h.api('projects/inspect', { path })
  const p = await h.api('projects', {
    path,
    profile: { ...scan.profile, repository: true, editable: [] },
    base: scan.base,
  })
  await h.api('settings', {
    timeout: 5,
    target: routine,
    reviewer: routine,
    autoVisualRepair: true,
  })
  const { id } = await h.api('runs', objective(p.id))
  const work = h.work().catch((e: Error) => e)
  const lead = await task(h, 0)
  assert.equal(lead.stage, 'brief')
  assert.match(lead.packet.prompt, /one-element JSON array/)
  assert.deepEqual(lead.packet.editable, ['verification.json'])
  assert.equal((await lead.send('workspace')).status, 400)
  await lead.complete(reply(brief))
  const build = await task(h, 1)
  assert.equal(build.packet.workspace, true)
  assert.match(build.packet.prompt, /Keep earlier hikes/)
  assert.equal((await build.send('workspace')).status, 200)
  assert.ok(!(await lead.send('complete', { edits: reply(brief) })).ok)
  await build.complete(
    { 'index.html': readFileSync(join(h.repo, 'index.html'), 'utf8') + examples.browser.addition },
    { commands: ['node --version'], observation: 'Build double' },
  )
  const plan = await task(h, 2)
  await plan.complete(proofResponse(plan.packet.prompt))
  const review = await task(h, 3)
  assert.equal(review.stage, 'review')
  assert.ok(!review.packet.workspace)
  assert.match(review.packet.prompt, /li:first-child/)
  await review.complete(verdict())
  const visual = await task(h, 4)
  assert.equal(visual.stage, 'visual')
  assert.ok(visual.packet.image)
  assert.deepEqual(visual.packet.editable, ['visual.json'])
  assert.doesNotMatch(visual.packet.prompt, /li:first-child/)
  const { state } = await read(h.db)
  assert.equal(state.visualTasks.length, 0)
  assert.equal(state.runs[0].status, 'verifying')
  assert.ok(!(await h.request('runs/' + id, { action: 'approve' })).ok)
  await h.api('runs/' + id, { action: 'cancel' })
  assert.ok(!(await visual.send('complete', { edits: { 'visual.json': '{}' } })).ok)
  assert.ok((await work) instanceof Error)
  assert.equal((await h.state()).runs[0].status, 'cancelled')
})

test('An expired correction cannot be replayed and verification resumes from its private checkpoint', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const { id: project } = await h.api('projects', { path })
  await h.api('settings', { target: routine, timeout: 5 })
  const { id } = await h.api('runs', objective(project))
  const work = h.work().catch((e: Error) => e)
  const lead = await task(h, 0)
  const replies = await Promise.all(
    [0, 1].map(() => lead.send('complete', { edits: reply(brief) })),
  )
  assert.equal(replies.filter((r) => r.ok).length, 1)
  const build = await task(h, 1)
  const html = JSON.parse(build.packet.prompt.split('\n').at(-1))['index.html']
  await build.complete({ 'index.html': html + examples.browser.addition })
  const plan = await task(h, 2)
  await plan.complete(proofResponse(plan.packet.prompt))
  const review = await task(h, 3)
  await review.complete(verdict(true))
  const correction = await task(h, 4)
  assert.match(correction.packet.prompt, /Increase contrast/)
  const current = await read(h.db)
  const first = current.state.runs[0]
  assert.equal(first.studio?.correction?.sha, first.saved?.sha)
  current.state.jobs[0].deadline = Date.now() - 1
  await current.save()
  assert.equal((await h.state()).runs[0].status, 'failed')
  assert.ok(!(await correction.send('complete', { edits: { 'index.html': 'late' } })).ok)
  assert.ok((await work) instanceof Error)
  await h.api('runs/' + id, { action: 'retry' })
  const resumed = h.work().catch((e: Error) => e)
  const scout = await task(h, 5)
  assert.equal(scout.stage, 'review')
  await scout.complete(verdict(true))
  assert.equal(await resumed, undefined)
  const [run, old] = (await h.state()).runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.candidate, first.saved?.sha)
  assert.equal(run.studio?.review?.verdict, 'changes')
  assert.deepEqual(run.studio?.correction, old.studio?.correction)
  assert.equal(h.fires.length, 6)
  assert.equal(h.head(), first.base)
})

test('Visual defects trigger the one correction before review and fresh evidence replaces the first verdict', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', {
    target: routine,
    reviewer: routine,
    timeout: 5,
    autoVisualRepair: true,
  })
  const { id: project } = await h.api('projects', { path })
  const { id } = await h.api('runs', objective(project))
  const work = h.work().catch((e: Error) => e)
  await (await task(h, 0)).complete(reply(brief))
  const build = await task(h, 1)
  const html = JSON.parse(build.packet.prompt.split('\n').at(-1))['index.html']
  await build.complete({ 'index.html': html + examples.browser.addition })
  const plan = await task(h, 2)
  await plan.complete(proofResponse(plan.packet.prompt))
  await (await task(h, 3)).complete(verdict())
  const assess = async (index: number) => {
    const visual = await task(h, index)
    assert.equal(visual.stage, 'visual')
    const { state } = await read(h.db)
    const code = state.jobs[0].studio?.code
    const pass = { status: 'pass', note: 'OK' }
    const design = {
      status: 'concern',
      note: 'Private assessment',
      defect: { kind: 'overlap', view: 'desktop', zone: 'top', confidence: 'high' },
    }
    await visual.complete({
      'visual.json': JSON.stringify({
        code,
        objective: pass,
        design,
        regressions: pass,
        evidence: pass,
      }),
    })
    return visual
  }
  const first = await assess(4)
  const correction = await task(h, 5)
  assert.equal(correction.stage, 'repair')
  assert.match(correction.packet.prompt, /desktop top · overlap/)
  assert.doesNotMatch(correction.packet.prompt, /Private assessment/)
  await correction.complete({
    'index.html': html + examples.browser.addition + '<style>li{padding:10px}</style>',
  })
  await (await task(h, 6)).complete(verdict())
  const last = await assess(7)
  assert.notEqual(last.packet.image, first.packet.image)
  assert.equal(await work, undefined)
  const state = await h.state()
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].status, 'review')
  assert.equal(state.runs[0].visual?.status, 'complete')
  assert.ok(state.runs[0].repaired)
  assert.equal(state.runs[0].id, id)
  assert.equal(h.fires.length, 8)
})

test('Studio and Solo run independently and an approved publication goes ahead of queued Studio work', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const prior = await h.seed()
  const b = await h.api('projects', { path: 'test/second' })
  const c = await h.api('projects', { path: 'test/third' })
  await h.api('settings', { target: routine, parallel: 2, timeout: 5 })
  const first = await h.api('runs', objective(b.id))
  const solo = await h.api('runs', { ...objective(c.id), mode: 'solo' })
  assert.equal(first.status, 'building')
  assert.equal(solo.status, 'building')
  await h.api('settings', { parallel: 1, timeout: 5 })
  await h.api('runs/' + solo.id, { action: 'cancel' })
  const queued = await h.api('runs', objective(c.id))
  assert.equal(queued.status, 'queued')
  await h.api('runs/' + prior.id, { action: 'approve' })
  await h.api('runs/' + first.id, { action: 'cancel' })
  assert.equal(h.jobs.at(-1)?.role, 'publish')
  await h.work()
  assert.equal(h.head(), prior.candidate)
  const runs = (await h.state()).runs
  assert.equal(runs.find((r) => r.id === queued.id)?.status, 'building')
  assert.equal(runs.find((r) => r.id === first.id)?.status, 'cancelled')
  await h.api('runs/' + queued.id, { action: 'cancel' })
})
