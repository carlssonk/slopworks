import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '@hono/node-server'
import { api } from '../server/api.ts'
import { fixture, goal } from './studio-fixture.ts'

test('Studio is opt-in and returns a first-pass card on desktop and mobile', async (t) => {
  const { store, root, builds } = fixture()
  let port = 0
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => api(store, port).fetch(req) })
  await once(server, 'listening')
  port = (server.address() as { port: number }).port
  const browser = await chromium.launch()
  t.after(async () => {
    for (const controller of store.active.values()) controller.abort()
    server.close()
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  })
  const page = await browser.newPage()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port)
  await button('Agents').click()
  await button('Edit Mika · Builder · Idle').focus()
  await page.keyboard.press('Enter')
  await page.getByLabel('Display name').fill('Nori')
  await page.getByLabel('Palette').selectOption('Lilac')
  await page.getByLabel('Accessory').selectOption('Glasses')
  await page.getByLabel('Role instructions').fill('Keep the logging form accessible.')
  await page.getByText('Instructions and allowed inputs').press('Enter')
  await page.getByText(/Apply this specialty/).waitFor()
  await button('Save profile').press('Enter')
  await button('Edit Nori · Builder · Idle').waitFor()
  await page.reload()
  await button('Agents').click()
  await button('Edit Nori · Builder · Idle').click()
  await button('Reset to defaults').click()
  assert.equal(await page.getByLabel('Display name').inputValue(), 'Mika')
  await page.keyboard.press('Escape')
  await button('New objective').click()
  assert.equal(await button('Solo').getAttribute('aria-pressed'), 'true')
  await button('Studio').click()
  await page.locator('.team-lineup').getByText('Nori', { exact: true }).waitFor()
  await page.getByLabel('What should change?').fill(goal)
  await button('Start run').click()
  await page.getByRole('button', { name: /Review feed/ }).click()
  await page.locator('article.review').waitFor({ timeout: 120000 })
  const [run] = store.state.runs
  assert.equal(run.status, 'review')
  assert.equal(builds.length, 1)
  assert.match(builds[0], /Keep the logging form accessible/)
  assert.equal(run.studio?.team?.Mika.palette, 'Lilac')
  await button('Agents').click()
  await button('Edit Nori · Builder · Idle').click()
  await button('Reset to defaults').click()
  await button('Save profile').click()
  await button('Edit Mika · Builder · Idle').waitFor()
  assert.equal(run.studio?.review?.verdict, 'pass')
  assert.ok(run.studio.ended! > run.time)
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [812, 375],
  ]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    if (width === 390) {
      await button('Settings').click()
      await page.getByRole('switch', { name: 'Dark mode' }).click()
      await page.keyboard.press('Escape')
      assert.equal(
        await page.evaluate(() => document.documentElement.classList.contains('dark')),
        false,
      )
    }
    await button('Studio · Scout reviewed').waitFor()
    assert.equal(await page.locator('.studio-summary .team-face').count(), 3)
    assert.equal(await page.locator('article.review').count(), 1)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const control of [
      button('Approve'),
      button('Redirect'),
      button('Reject'),
      page.locator('article.review video').first(),
    ]) {
      const rect = await control.boundingBox()
      assert.ok(
        rect &&
          rect.y >= 0 &&
          rect.y + rect.height <= height &&
          rect.x >= 0 &&
          rect.x + rect.width <= width,
      )
    }
    await button('Studio · Scout reviewed').click()
    await page.getByText('Atlas’s brief for Nori').click()
    await page
      .locator('details[open]')
      .getByText('Filter hikes by star and return to All.')
      .waitFor()
    await button('Close panel').click()
  }
})
