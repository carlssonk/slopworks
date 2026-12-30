import { chooseExtras, everything } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import type { Builder } from '../server/builder.ts'
import { blob } from '../server/git.ts'
import { effortRisk, needsChallenge, visibilityOnly, effortSummary } from '../src/effort.ts'
import type { Run } from '../src/model.ts'
import { fixture } from './trail-fixture.ts'

test('auto reacts to cost and detectability, and distinguishes visibility from stronger assertions', () => {
  assert.match(effortRisk('Prevent duplicate payments')!, /financial/)
  assert.match(effortRisk('Migrate saved games')!, /restore/)
  assert.match(effortRisk('Intermittent multiplayer desync')!, /Timing/)
  assert.match(effortRisk('Update permissions')!, /Access/)
  assert.equal(effortRisk('Change the road surface'), undefined)
  const feature: Run['feature'] = {
    requirements: [
      { label: 'Uneven plate', interactive: false },
      { label: 'Coffee spill', interactive: false },
      { label: 'Title', interactive: false },
      { label: 'Show settings', interactive: true },
    ],
    steps: [
      { test: 1, visible: 'canvas' },
      { test: 2, visible: 'canvas' },
      { test: 3, visible: 'h1' },
      { test: 3, text: 'Night' },
      { click: 'button' },
      { test: 4, visible: 'form' },
    ],
  }
  assert.deepEqual([...visibilityOnly(feature)], [0, 1])
  const run = { feature, effort: 'standard', autoEffort: {} } as Run
  assert.ok(needsChallenge(run))
  assert.ok(!needsChallenge({ ...run, autoEffort: undefined }))
  assert.ok(!needsChallenge({ ...run, localReviewer: 'adapter' }))
  assert.ok(!needsChallenge({ ...run, rerecord: true, effort: 'high' }))
  assert.ok(needsChallenge({ ...run, feature: undefined, effort: 'high' }))
})

test('fixed effort wins over recommendations and risk, and pasted logs cannot force escalation', (t) => {
  for (const effort of ['standard', 'auto', 'high'] as const) {
    const { store, p, root } = fixture()
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const run = store.start(
      p.id,
      effort === 'standard' ? 'Protect payments' : 'Make the title clearer',
      '',
      undefined,
      undefined,
      { effort, evidence: 'billing auth payments', recommendedHigh: effort === 'standard' },
    )
    assert.equal(run.effort, effort === 'high' ? 'high' : 'standard')
    assert.equal(!!run.autoEffort, effort === 'auto')
  }
})

test('Extras leave effort unset and a visibility-only result gets one independent challenge', async (t) => {
  const { store, root } = fixture()
  const calls: string[] = []
  const builder: Builder = async (p, r, start) => {
    calls.push('build ' + r.effort)
    return {
      'index.html':
        blob(p.path, start, 'index.html').toString() + '<style>h1{color:#7441bd}</style>',
    }
  }
  builder.ask = async (prompt, _signal, effort) => {
    if (prompt.includes('Refine the owner'))
      return JSON.stringify({
        goal: 'Give the title more contrast',
        assumption: 'Preserve size.',
        questions: [],
      })
    if (prompt.includes('Before implementation')) {
      calls.push('criteria ' + effort)
      return JSON.stringify([{ label: 'The title is easy to read', interactive: false }])
    }
    if (prompt.includes('Independently attempt')) {
      calls.push('challenge ' + effort)
      assert.match(prompt, /Presence cannot establish/)
      return JSON.stringify({
        verdict: 'concern',
        finding: 'Contrast is unmeasured.',
        check: 'Compare title and background.',
      })
    }
    calls.push('demo ' + effort)
    return JSON.stringify([{ test: 1, visible: 'h1' }])
  }
  store.builder = builder
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    for (const c of store.active.values()) c.abort()
    server.close()
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(45000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  await button('New task').click()
  const goal = page.getByLabel('Planning message')
  assert.equal(await page.getByRole('combobox', { name: 'Effort', exact: true }).count(), 0)
  await goal.fill('Fix an intermittent crash')
  await button('More planning options').click()
  await button('Improve prompt').click()
  await button('Use prompt').click()
  await button('Edit').click()
  await page.getByLabel('Edit task description').fill('Make the trail heading stand out')
  await button('Save').click()
  await chooseExtras(page, everything)
  await button('Start task').click()
  const checks = page.getByRole('button', { name: /Review evidence/ })
  await checks.waitFor()
  const run = store.state.runs[0]
  assert.deepEqual(calls, [
    'criteria undefined',
    'build undefined',
    'demo undefined',
    'challenge high',
  ])
  assert.equal(run.challenge?.verdict, 'concern')
  assert.equal(run.effort, undefined)
  assert.match(await checks.innerText(), /Review evidence/)
  await checks.click()
  await page.locator('.manual-proof').getByText('The title is easy to read').waitFor()
  // The owner chose this review. Only an automatic choice needs explaining.
  assert.equal(await page.getByText(/Visibility alone could not/).count(), 0)
  assert.match(
    effortSummary({ ...run, effort: 'standard', autoEffort: {} })!,
    /Visibility alone could not/,
  )
  await button('Close panel').click()
  await button('Approve').click()
  await page.getByText(/One requirement has only a visibility check/).waitFor()
})
