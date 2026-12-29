import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { harness } from './cloud-harness.ts'
import { post } from '../runner/client.ts'

test('Agents pairs an outbound runner and saves a subscription target on desktop and mobile', async (t) => {
  const h = await harness()
  t.after(h.close)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1250, height: 940 } })
  page.setDefaultTimeout(7500)
  await page.route(h.url + '/**', async (route) => {
    const req = route.request()
    const headers = { ...req.headers(), 'cf-access-jwt-assertion': h.jwt }
    const res = await route.fetch({ headers })
    await route.fulfill({ response: res })
  })
  const home = await page.goto(h.url + '/')
  assert.equal(home?.status(), 200)
  assert.equal(page.url(), h.url + '/')
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Agents')
  await click('Pair runner')
  await click('Generate code')
  const code = await page.getByLabel(/One-time code/).inputValue()
  await post({ url: h.url, secret: code }, 'connect', {
    name: 'Living room Mac',
    agents: ['Codex', 'Claude Code'],
    slots: 2,
  })
  await page.keyboard.press('Escape')
  await page.getByText('Living room Mac', { exact: false }).first().waitFor()
  await page
    .getByLabel('Agent and authentication')
    .selectOption({ label: 'Claude Code · Living room Mac' })
  for (const name of [
    'Parallel jobs',
    'Time limit per run',
    'Pending reviews per project',
    'Advanced team settings',
  ]) {
    assert.equal(await page.getByText(name, { exact: true }).count(), 0)
  }
  await click('Save settings')
  await page.getByText('Settings saved').waitFor()
  assert.equal((await h.state()).target?.agent, 'Claude Code')
  assert.equal((await h.state()).parallel, 2)
  for (const width of [1250, 375]) {
    await page.setViewportSize({ width, height: 940 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (process.env.SLOPWORKS_SCREENSHOTS)
      await page.screenshot({ path: '/tmp/slop-agents-' + width + '.png', fullPage: true })
  }
  await click('Pause')
  await click('Resume')
  await click('Disconnect')
  await click('Disconnect runner')
  await page.getByText('Runner disconnected').waitFor()
  assert.equal((await h.state()).machines?.length, 0)
})
