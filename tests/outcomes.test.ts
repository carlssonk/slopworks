import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { chromium } from 'playwright'
import { summary, objectives } from '../src/metrics.ts'
import { northCoast } from './autonomy-demo.ts'
import { goal } from './autonomy-fixture.ts'

// Keep one test anchored in the documented owner experience. Only the
// provider is scripted. Both changes use the same disposable project.
test('A phone user can carry a saved check and guidance from a standing goal to an idea and measure both decisions', async (t) => {
  const { server, store, root } = northCoast()
  t.after(() => {
    for (const active of store.active.values()) active.abort()
    server.close()
    rmSync(root, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 375, height: 745 },
    isMobile: true,
    hasTouch: true,
  })
  page.setDefaultTimeout(10000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  const click = (name: string) => button(name).click()
  const merge = async (keep = false) => {
    await button('Approve').waitFor({ timeout: 120000 })
    await click('Approve')
    if (keep) await page.locator('[name=saveCheck]').check()
    await click('Merge locally')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  await page.goto('http://127.0.0.1:' + address.port)
  await click('New task')
  await page.getByRole('radio', { name: 'Explore' }).check()
  await page.getByLabel('What would you like to accomplish?').fill(goal)
  await page.locator('.task-fields .auto-meta').waitFor()
  await click('Start task')
  await button('View change').waitFor({ timeout: 120000 })
  await click('View change')
  await merge(true)
  const first = store.state.runs[0]
  assert.equal(first.status, 'approved')
  assert.equal(store.state.projects[0].regressions?.[0].source, first.id)
  await click('Activity')
  await page.getByText('Did you keep this change?').click()
  const note = 'Keep the last selected mode after reload.'
  await page.getByLabel('Outcome', { exact: true }).selectOption('kept')
  await page.getByLabel('What happened? (optional)').fill(note)
  await click('Save follow-up')
  await page.getByText('Follow-up · kept').waitFor()
  await click('Projects')
  await click('Project memory')
  await click('Review entry')
  await click('Save entry')
  await page.getByText('Confirmed · 1/24').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await click('Activity')
  await click('Ideas')
  await page.getByText('Turn into a task').click()
  await click('Start change')
  await merge()
  const second = store.state.runs[0]
  assert.equal(second.base, first.candidate)
  assert.ok(second.memory?.some((entry) => entry.includes(note)))
  assert.match(second.checks!.join(' '), /Saved regression passed/)
  assert.equal(second.idea?.session, first.autonomy)
  await click('Activity')
  await click('Insights')
  await page.getByLabel('Compare by').selectOption('origin')
  await page.getByLabel('Comparison metric').selectOption('keptPerHour')
  await page.getByText(/1 of 2 qualify/).waitFor()
  const report = summary(objectives(store.state.runs))
  assert.equal(report.accepted, 2)
  assert.equal(report.measured, 2)
  assert.equal(report.kept, 1)
  assert.equal(report.keptPerHour, undefined)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
})
