import { planned } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { suggestions } from '../src/memory.ts'
import { objectives, summary } from '../src/metrics.ts'
import { fixture } from './trail-fixture.ts'
import { followup, updateMemory } from '../server/memory.ts'
import { measured, providerRequest, providerResult } from '../server/meter.ts'
import { instructions } from '../server/builder.ts'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import type { Run } from '../src/model.ts'

test('memory requires an explicit scoped confirmation and keeps all source decisions across edits and restarts', (t) => {
  const { root, store, p } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = store.start(p.id, 'Save entries', '')
  store.active.clear()
  run.status = 'approved'
  followup(store.state, run.id, { status: 'regression', note: 'Lost a saved entry' })
  const repeat = { ...run, id: crypto.randomUUID() }
  store.state.runs.unshift(repeat)
  const groups = suggestions(store.state, p.id)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].sources.length, 2)
  const other = { ...p, id: crypto.randomUUID() }
  store.state.projects.push(other)
  const add = {
    action: 'add',
    kind: 'Guidance',
    version: 0,
    text: 'Preserve every entry after a reload',
    source: groups[0].sources[0],
  }
  assert.throws(() => updateMemory(store.state, other.id, add), /no longer/)
  updateMemory(store.state, p.id, add)
  assert.throws(() => updateMemory(store.state, p.id, add), /changed/)
  assert.equal(suggestions(store.state, p.id).length, 0)
  const id = store.state.memory![p.id].rules[0].id
  const next = store.start(p.id, 'Improve the footer', '', undefined, undefined, {
    layers: planned,
  })
  assert.ok(instructions(p, next, next.base, new AbortController().signal).includes(add.text))
  assert.equal(store.start(other.id, 'Different project', '').memory, undefined)
  updateMemory(store.state, p.id, {
    action: 'edit',
    id,
    kind: 'Avoid',
    text: 'Dropping old entries',
    version: 1,
  })
  assert.ok(next.memory![0].includes(add.text))
  assert.equal(store.state.memory![p.id].rules[0].sources.length, 2)
  store.save()
  const reopened = new Store(root)
  updateMemory(reopened.state, p.id, { action: 'remove', id, version: 2 })
  assert.equal(reopened.start(p.id, 'After removal', '').memory, undefined)
})
test('insights link attempts, repairs and owner feedback and distinguish missing cost from measured zero', async () => {
  const original = { id: 'a', status: 'failed', time: 100, project: 'p', provider: 'Codex' } as Run
  const retry = {
    ...original,
    id: 'b',
    retryOf: 'a',
    status: 'revised',
    delivered: 200,
    reviewMs: 10000,
  } as Run
  const revision = {
    ...original,
    id: 'c',
    parent: 'b',
    status: 'approved',
    delivered: 600,
    feedback: 'Fix it',
    reviewMs: 20000,
    repaired: true,
    followup: { status: 'regression', time: 1000, note: 'Broken' },
  } as Run
  const rejected = { ...original, id: 'd', status: 'rejected', reviewMs: 30000 } as Run
  const runs = [revision, retry, rejected, original]
  assert.equal(summary(objectives(runs)).estimate, undefined)
  assert.equal(summary(objectives(runs)).wait, undefined)
  original.startedAt = original.time + 80
  rejected.startedAt = rejected.time
  await measured(async () => {
    providerRequest()
    providerResult({ usage: { input_tokens: 5, output_tokens: 2 }, total_cost_usd: 0 })
    providerRequest()
    return {}
  }, revision)({} as never, revision, '', new AbortController().signal)
  const metrics = summary(objectives(runs))
  assert.deepEqual(
    [
      metrics.n,
      metrics.attempts,
      metrics.accepted,
      metrics.rejected,
      metrics.regressions,
      metrics.failures,
      metrics.retries,
      metrics.repairs,
      metrics.redirects,
    ],
    [2, 4, 1, 1, 1, 1, 1, 1, 1],
  )
  assert.equal(metrics.estimate, 0)
  assert.equal(metrics.wait, 40)
  assert.equal(metrics.started, 2)
  assert.equal(metrics.acceptance, 0.5)
  assert.equal(metrics.decided, 2)
  assert.equal(summary(objectives([original])).acceptance, undefined)
  assert.equal(metrics.calls, 2)
  assert.equal(metrics.tokens, 7)
  assert.equal(metrics.rate, 60)
  assert.equal(metrics.perMinute, 1)
  assert.equal(metrics.timedApprovals, 1)
  assert.deepEqual(
    objectives(runs).map((i) => i.extra),
    [true, false],
  )
  assert.equal(metrics.ready, 100)
  delete revision.reviewMs
  assert.equal(summary(objectives(runs)).measured, 1)
})
test('Kept outcomes per hour include rejections and require follow-up after the selected interval', () => {
  const approved = {
    id: 'a',
    status: 'approved',
    project: 'p',
    time: 0,
    decided: 100,
    reviewMs: 900000,
    followup: { status: 'kept', time: 100 + 7 * 86400000, note: '' },
  } as Run
  const rejected = {
    ...approved,
    id: 'b',
    status: 'rejected',
    reviewMs: 2700000,
    followup: undefined,
  } as Run
  const group = objectives([approved, rejected])
  assert.equal(summary(group, 7).keptPerHour, 1)
  assert.equal(summary(group, 30).keptPerHour, undefined)
  assert.equal(summary(group, 30).timedReports, 0)
  assert.equal(summary(group, 30).accepted, 1)
  approved.followup!.status = 'reverted'
  assert.equal(summary(group, 7).keptPerHour, 0)
  delete approved.followup
  assert.equal(summary(group).keptPerHour, undefined)
})
test('mobile owner records an outcome, confirms guidance and inspects the underlying attempts', async (t) => {
  const { root, store, p } = fixture()
  const item = store.start(p.id, 'Preserve entries', '')
  store.active.clear()
  item.status = 'approved'
  item.reviewMs = 21000
  item.decided = Date.now()
  const second = store.start(p.id, 'Show a preview', '')
  store.active.clear()
  second.status = 'rejected'
  second.reviewMs = 39000
  second.repaired = true
  store.save()
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const b = await chromium.launch()
  t.after(async () => {
    await b.close()
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  const page = await b.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(6000)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  await page.goto('http://127.0.0.1:' + port)
  await click('Activity')
  await page.getByText('Did you keep this change?').click()
  await page.getByLabel('Outcome', { exact: true }).selectOption('regression')
  await page.getByLabel('What happened? (optional)').fill('Lost previous hikes')
  await click('Save follow-up')
  await page.getByText('Follow-up · regression').waitFor()
  await click('Insights')
  await page.getByText(/1 regression\b/).waitFor()
  await page.getByLabel('Compare by').selectOption('work')
  await page.getByLabel('Comparison metric').selectOption('keptPerHour')
  assert.equal(await page.getByText('1 timed task · 0.00', { exact: true }).count(), 2)
  await page.getByLabel('Follow-up after approval').selectOption('7')
  await page.getByText('1 timed task · Unknown', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('Compare by').selectOption('builder')
  await page.getByText('Inspect attempts').click()
  await page.getByText('Lost previous hikes', { exact: true }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('Projects')
  await click('Project memory')
  await click('Review entry')
  await click('Save entry')
  await page.getByText('Confirmed · 1/24').waitFor()
  assert.match(store.state.memory![p.id].rules[0].text, /Lost previous/)
  await click('Forget')
  await page.getByText('Confirmed · 0/24').waitFor()
})
