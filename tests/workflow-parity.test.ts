import { everything } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { realpathSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { api } from '../server/api.ts'
import { Store } from '../server/store.ts'
import { blob, git, inspect } from '../server/git.ts'
import { nativeInstructions } from '../server/native.ts'
import type { Builder } from '../server/builder.ts'
import { busy, type Project, type Run } from '../src/model.ts'
import { harness } from './cloud-harness.ts'

// Both HTTP adapters start at exactly the same Git commit. Provider calls are
// scripted, but the requests, Git operations, Chromium checks and publication
// all run through the product. Compare prompts too, not just terminal status.
function scriptedAgent() {
  const calls: { stage: string; effort?: string; prompt: string; image: boolean }[] = []
  const builder: Builder = async (p, run, sha, _, image) => {
    calls.push({
      stage: run.repairReason ? 'repair' : 'implementation',
      prompt: nativeInstructions(p, run),
      effort: run.effort,
      image: !!image,
    })
    const color = run.feedback ? '#005599' : run.repairReason ? '#102030' : '#334455'
    run.native = true
    run.builderReport = { commands: ['Read index.html'], observation: 'Inspected the heading.' }
    return {
      'index.html':
        blob(p.path, sha, 'index.html').toString() + '<style>h1{color:' + color + '}</style>',
    }
  }
  builder.native = true
  let plans = 0
  builder.ask = async (prompt, _signal, effort, _schema, image) => {
    const stage = prompt.includes('Before implementation')
      ? 'criteria'
      : prompt.includes('Independently attempt')
        ? 'challenge'
        : 'plan'
    calls.push({ stage, prompt, effort, image: !!image })
    if (stage === 'criteria')
      return JSON.stringify([{ label: 'Heading has the requested color', interactive: false }])
    if (stage === 'challenge')
      return JSON.stringify({
        verdict: 'clear',
        finding: 'The color was checked.',
        check: 'Check title legibility.',
      })
    if (++plans === 1) return '[]'
    return JSON.stringify([
      {
        test: 1,
        selector: 'h1',
        style: 'color',
        value: prompt.includes('Use #005599') ? 'rgb(0, 85, 153)' : 'rgb(16, 32, 48)',
      },
    ])
  }
  return { builder, calls }
}

function productResult(run: Run) {
  const {
    goal,
    criteria,
    feedback,
    base,
    branch,
    revision,
    status,
    effort,
    autoEffort,
    defect,
    feature,
    verification,
    checks,
    native,
    challenge,
    region,
    diff,
    usage,
    builderReport,
    evidence,
    repaired,
    requirements,
    preferences,
    memory,
  } = run
  return JSON.parse(
    JSON.stringify({
      complete: !!run.endedAt,
      reviewMs: run.reviewMs,
      error: run.error,
      goal,
      criteria,
      feedback,
      base,
      branch,
      revision,
      status,
      effort,
      autoEffort,
      defect,
      feature,
      verification,
      checks,
      native,
      challenge,
      region,
      diff,
      usage,
      builderReport,
      evidence,
      repaired,
      requirements,
      preferences,
      memory,
    }),
  )
}

test('Both HTTP paths make identical decisions through replanning, repair, review, screenshot redirect and approval', async (t) => {
  const h = await harness(false, false, true)
  t.after(h.close)
  const left = scriptedAgent()
  const right = scriptedAgent()
  const store = new Store(join(dirname(h.repo), 'local'), left.builder)
  const local = api(store, 12345)
  const host = '127.0.0.1:12345'
  async function send(path: string, body: object) {
    const response = await local.request('/api/' + path, {
      method: 'POST',
      headers: { host, origin: 'http://' + host, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await response.json()) as { error?: string }
    assert.ok(response.ok, data.error)
    return data
  }
  const { base, profile } = inspect(realpathSync(h.repo))
  profile.instructions = 'Preserve the rest of the page.'
  profile.shareRuntime = true
  const p = (await send('projects', { path: realpathSync(h.repo), profile, base })) as Project
  const q = await h.api('projects', { path: 'test/trails', profile, base })
  const request = {
    goal: 'Set the heading to #102030',
    evidence: 'Keep the title readable on mobile.',
    layers: everything,
    effort: 'auto',
  }
  await send('runs', { ...request, project: p.id, version: p.version })
  await h.api('runs', { ...request, project: q.id, version: q.version })
  async function compare() {
    await h.work(undefined, right.builder)
    for (let i = 0; i < 800 && busy(store.state.runs[0]); i++) await sleep(50)
    const a = store.state.runs[0]
    const b = (await h.state()).runs[0]
    assert.equal(a.status, 'review', a.error)
    assert.equal(b.status, 'review', b.error)
    assert.ok(a.endedAt && a.endedAt === a.delivered)
    assert.ok(b.endedAt && b.endedAt === b.delivered)
    assert.deepEqual(productResult(b), productResult(a))
    assert.deepEqual(right.calls, left.calls)
    assert.equal(git(h.repo, 'rev-parse', 'HEAD'), base)
    assert.equal(h.head(), base)
    return { a, b }
  }
  const original = await compare()
  assert.deepEqual(
    left.calls.map(({ stage, effort }) => [stage, effort]),
    [
      ['criteria', 'standard'],
      ['implementation', 'standard'],
      ['plan', 'standard'],
      ['plan', 'high'],
      ['repair', 'high'],
      ['challenge', 'high'],
    ],
  )
  const feedback = {
    action: 'redirect',
    reason: 'Use #005599',
    reviewMs: 1200,
    region: { device: 'desktop', x: 10, y: 15, width: 220, height: 60 },
  }
  await send('runs/' + original.a.id, feedback)
  await h.api('runs/' + original.b.id, feedback)
  const next = await compare()
  assert.equal(next.a.evidence, request.evidence)
  assert.ok(left.calls.findLast((c) => c.stage === 'implementation')?.image)
  assert.equal(original.a.status, 'revised')
  const prior = (await h.state()).runs[1]
  assert.equal(prior.status, 'revised')
  assert.equal(prior.reviewMs, 1200)
  assert.equal(original.a.reviewMs, prior.reviewMs)

  const followup = { goal: 'Wait for the new color' }
  await send('runs', { ...followup, project: p.id, waitFor: next.a.id })
  await h.api('runs', { ...followup, project: q.id, waitFor: next.b.id })
  const waiting = store.state.runs[0]
  const remoteWaiting = (await h.state()).runs[0]
  assert.equal(waiting.status, 'queued')
  assert.equal(remoteWaiting.status, 'queued')
  const cancel = { action: 'cancel' }
  await send('runs/' + waiting.id, cancel)
  await h.api('runs/' + remoteWaiting.id, cancel)
  assert.equal(waiting.status, 'cancelled')
  assert.ok(waiting.endedAt)
  assert.deepEqual(productResult(waiting), productResult((await h.state()).runs[0]))

  const approve = { action: 'approve', reviewMs: 3100 }
  await send('runs/' + next.a.id, approve)
  await h.api('runs/' + next.b.id, approve)
  await h.work()
  assert.equal(git(h.repo, 'rev-parse', 'HEAD'), next.a.candidate)
  assert.equal(h.head(), next.b.candidate)
  assert.equal(git(h.repo, 'show', 'HEAD:index.html'), git(h.remote, 'show', 'HEAD:index.html'))
  const published = (await h.state()).runs.find((r) => r.id === next.b.id)!
  assert.equal(published.status, 'approved')
  assert.equal(published.reviewMs, 3100)
  assert.deepEqual(productResult(next.a), productResult(published))
})
