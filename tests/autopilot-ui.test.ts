import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { client, commit, setup } from './review-fixture.ts'
import { git } from '../server/git.ts'

test('Autopilot handoff, progress, stop and ordered review on desktop and mobile', async (t) => {
  const { root, repo, store, head, p } = setup(t)
  const base = head()
  const tree = join(root, 'coding agent')
  git(repo, 'worktree', 'add', '--detach', tree)
  const { run, url } = await client(t, store)
  const cli = async (...args: string[]) => JSON.parse((await run(tree, ...args, '--json')).stdout)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] })
  page.setDefaultTimeout(11000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  await page.goto(url)
  await button('Settings').click()
  await button('Autopilot').click()
  const copy = async () => {
    await button('Copy Autopilot instructions').click()
    await button('Copied').waitFor()
    return page.evaluate(() => navigator.clipboard.readText())
  }
  const firstPrompt = await copy()
  assert.ok(firstPrompt.includes('--project ' + p.id))
  assert.ok(firstPrompt.includes('--port ' + new URL(url).port))
  assert.ok(firstPrompt.includes('--limit 3'))
  assert.ok(firstPrompt.includes('--mode focused'))
  assert.ok(!firstPrompt.includes('FIRST TASK'))
  await page.getByRole('radio', { name: 'Open-ended' }).check()
  const request = page.getByLabel('Initial request (optional)')
  await request.fill("Improve today's menu")
  const custom = await copy()
  assert.ok(custom.includes('--mode open-ended'))
  assert.ok(custom.includes(" -- 'Improve today'\\''s menu'"))
  await request.fill('')
  assert.ok((await copy()).includes('across the project'))
  await page.getByLabel('Change limit').fill('')
  await page.getByRole('alert').waitFor()
  assert.equal(await button('Copy Autopilot instructions').count(), 0)
  await page.getByLabel('Time limit').selectOption('date')
  await page.getByLabel('Stop at local time').fill('2001-02-01T22:00')
  assert.equal(await button('Copy Autopilot instructions').count(), 0)
  await page.getByLabel('Stop at local time').fill('2099-12-01T12:15')
  const timed = await copy()
  assert.ok(timed.includes('--until 2099-12-'))
  assert.ok(!timed.includes('--limit'))
  await page.getByLabel('Change limit').fill('5')
  await page.getByLabel('Time limit').selectOption('30')
  assert.ok((await copy()).includes('--limit 5 --minutes 30'))
  await page.getByLabel('Run until I stop it').check()
  const manual = await copy()
  assert.ok(
    manual.includes('--continuous') && !manual.includes('--minutes') && !manual.includes('--limit'),
  )
  await button('Close').click()
  const pilot = await cli('autopilot', 'start', 'Add search', '--limit', '3')
  async function push(text: string) {
    appendFileSync(join(tree, 'index.html'), text + '\n')
    commit(tree, text)
    return cli('push', '--autopilot', pilot.id)
  }
  const first = await push('Search')
  await cli('autopilot', 'next', first.id, 'Explain empty results', 'Make search faster')
  const second = await push('Nothing found')
  await cli('autopilot', 'next', second.id, 'Improve focus')
  await page.getByText('Autopilot · 2 of 3 changes', { exact: true }).waitFor()
  const posts = page.getByRole('article')
  assert.equal(await posts.count(), 2)
  assert.equal(await posts.first().getByRole('heading').first().textContent(), 'Add search')
  const next = posts.nth(1)
  assert.equal(await next.getByRole('button', { name: 'Approve', exact: true }).isEnabled(), false)
  await button('View full description').click()
  await page.getByText('Make search faster', { exact: true }).waitFor()
  await button('Close').click()
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    await next.scrollIntoViewIfNeeded()
    const bar = page.locator('.pilot-bars')
    assert.ok(
      await bar.evaluate(
        (el) =>
          el.scrollHeight === el.clientHeight &&
          el.getBoundingClientRect().top >= 0 &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    await button('Stop Autopilot').click({ trial: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.pilot-summary').click()
  await button('Copy resume instructions').click()
  const resume = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(resume.includes('autopilot status ' + pilot.id))
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Stop Autopilot', exact: true })
    .click()
  await page.getByText(/2 of 3 changes · Stopped by user/).waitFor()
  await button('Close').click()
  assert.equal((await cli('autopilot', 'status', pilot.id)).phase, 'stopped')
  assert.equal(head(), base)
  assert.equal(await posts.count(), 2)
  await button('Approve').click()
  await button('Merge locally').click()
  await page.getByText('Merged locally').waitFor()
  assert.equal(head(), first.candidate)
  assert.equal(await posts.count(), 1)
  assert.ok(await button('Approve').isEnabled())
  assert.deepEqual(errors, [])
})
