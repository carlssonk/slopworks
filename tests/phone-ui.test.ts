import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { phoneHTTPS } from './phone-https.ts'
import { request } from 'node:http'
import { serve } from '@hono/node-server'
import { chromium, type Page } from 'playwright'
import { api } from '../server/api.ts'
import { Tasks } from '../server/tasks.ts'
import { Phone } from '../server/phone.ts'
import { setup } from './review-fixture.ts'
import { mockAgents } from './task-fixture.ts'

test('Mac pairs a phone over HTTPS, answers and marked revisions stay with the task, only manual approval releases', async (t) => {
  const { root, store, p, head } = setup(t)
  delete p.runner
  const base = head()
  const { origin, args } = await phoneHTTPS(t, root, (req, res) => {
    const forward = request(
      {
        hostname: '127.0.0.1',
        port: phone.listenerPort,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, 'x-forwarded-proto': 'https' },
      },
      (r) => {
        res.writeHead(r.statusCode!, r.headers)
        r.pipe(res)
      },
    )
    forward.on('error', () => {
      res.writeHead(502)
      res.end()
    })
    req.pipe(forward)
  })
  const phone = new Phone(root, { origin, port: 0 })
  const binaries = mockAgents(root)
  const tasks = new Tasks(store, binaries)
  let local = api(store, 0)
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => local.fetch(req) })
  t.after(() => {
    tasks.shutdown()
    phone.shutdown()
    server.close()
    for (const c of store.active.values()) c.abort()
  })
  await once(server, 'listening')
  const http = server.address()
  assert(http && typeof http !== 'string')
  local = api(store, http.port, { tasks, phone })
  const browser = await chromium.launch({ args })
  t.after(() => browser.close())
  const mac = await browser.newPage()
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    permissions: ['notifications'],
  })
  // Keep the actual service worker and notification permission flow. Replace
  // only registration with an external push service.
  await page.addInitScript(`
    Object.defineProperty(PushManager.prototype,'subscribe',{value:async()=>({
      toJSON:()=>({endpoint:'https://web.push.apple.com/test',keys:{auth:'a'.repeat(22),p256dh:'B'.repeat(87)}})
    })})
  `)
  const errors: string[] = []
  for (const tab of [mac, page]) {
    tab.on('pageerror', (e) => errors.push(e.message))
    tab.setDefaultTimeout(20000)
  }
  async function fits(p: Page) {
    assert(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open]')].every(
            (d) => d.scrollWidth <= d.clientWidth + 1,
          ),
      ),
    )
  }
  async function phoneSizes() {
    for (const [width, height] of [
      [320, 568],
      [844, 390],
      [430, 932],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await fits(page)
    }
  }
  const button = (name: string, tab = page) =>
    tab.getByRole('button', { name, exact: true }).first()
  const click = (name: string, tab = page) => button(name, tab).click()
  const close = () =>
    page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await mac.goto('http://127.0.0.1:' + http.port)
  await mac.getByRole('separator', { name: 'Chat width' }).waitFor()
  await mac.getByText('All caught up').waitFor()
  await mac.getByRole('button', { name: /Switch project/ }).click()
  await button('Manage projects', mac).waitFor()
  await mac.keyboard.press('Escape')
  const draft = mac.getByLabel('Task', { exact: true })
  const inbox = await mac.getByRole('region', { name: 'Change review' }).boundingBox()
  const composer = await draft.boundingBox()
  assert.ok(inbox && composer && inbox.x + inbox.width < composer.x)
  const right = await mac.locator('.composer-pane').boundingBox()
  assert.ok(right && Math.abs(inbox.width - right.width) < 1)
  assert.equal(
    await mac.locator('.chat-review').evaluate((el) => getComputedStyle(el).scrollbarWidth),
    'none',
  )
  await draft.fill('Draft in split view')
  await click('Reviewed', mac)
  await mac.getByText('No decisions yet').waitFor()
  assert.equal(await draft.inputValue(), 'Draft in split view')
  await click('For review', mac)
  await click('Review', mac)
  await click('New chat', mac)
  await draft.waitFor()
  await mac.getByRole('separator', { name: 'Chat width' }).waitFor()
  await click('Settings', mac)
  await mac.getByRole('button', { name: /Connect phone/ }).click()
  await click('Enable pairing', mac)
  await mac.getByAltText('Scan to pair with Slopworks').waitFor()
  const code = await mac.locator('.pair-info code').first().innerText()
  assert.match(code, /^[A-F0-9-]+$/)
  await fits(mac)
  await mac.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await click('Settings', mac)
  await mac.getByRole('button', { name: /Agent permissions/ }).click()
  await click('Allow commands', mac)
  await button('Disable commands', mac).waitFor()
  await fits(mac)
  await mac.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await click('Settings', mac)
  await mac.getByRole('button', { name: /Connect phone/ }).click()
  await page.goto(origin + '/#pair=' + code.replaceAll('-', ''))
  await button('Pair this phone').waitFor()
  assert.equal(page.url(), origin + '/')
  assert.equal(await page.getByLabel('Pairing code').inputValue(), code.replaceAll('-', ''))
  await phoneSizes()
  await click('Pair this phone')
  await button('Disconnect this phone').waitFor()
  await page.waitForFunction(() =>
    navigator.serviceWorker.getRegistration().then((r) => r?.active?.state === 'activated'),
  )
  await click('Enable notifications')
  await button('Turn off notifications').waitFor()
  assert.equal(phone.status().devices[0].notifications, true)
  const [worker] = page.context().serviceWorkers()
  assert(worker)
  // Inspect the OS notification boundary without delivering to any device.
  const alert = await worker.evaluate(`(async()=>{
    self.registration.showNotification=async(title,data)=>{self.captured={title,...data}}
    self.dispatchEvent(new PushEvent("push",{data:JSON.stringify({kind:"review",id:"00000000-0000-4000-8000-000000000001"})}))
    return self.captured
  })()`)
  assert.deepEqual(alert, {
    title: 'Slopworks',
    body: 'A change is ready for your review.',
    icon: '/icon-192.png',
    tag: '00000000-0000-4000-8000-000000000001',
    data: '00000000-0000-4000-8000-000000000001',
  })
  await click('Turn off notifications')
  await button('Enable notifications').waitFor()
  assert.equal(phone.status().devices[0].notifications, false)
  await close()
  assert.equal(await button('Connect project').count(), 0)
  assert.equal(await button('Agent setup').count(), 0)
  assert.equal(await page.getByLabel('Task mode').count(), 0)
  await page.getByText(/Commands and network allowed/).waitFor()
  const attach = async () => {
    await page.locator('input[type="file"]').last().setInputFiles('public/icon-192.png')
    await page.getByAltText('Attached reference').waitFor()
  }
  await attach()
  await click('Remove image')
  await attach()
  await page.getByLabel('Task', { exact: true }).fill('Ask first')
  await phoneSizes()
  // Keep the draft and reconnect without a reload, including on an HTTP 304.
  await page.route('**/api/state', (route) => route.abort('failed'))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByText('Reconnecting to Slopworks…').waitFor()
  await page.unroute('**/api/state')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.getByText('Reconnecting to Slopworks…').waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('Task', { exact: true }).inputValue(), 'Ask first')
  await click('Send task')
  await page.getByText('Which color?', { exact: true }).first().waitFor()
  await page.reload()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('separator', { name: 'Chat width' }).waitFor()
  await page.getByText('No review yet').waitFor()
  await page.getByAltText('Reference image').waitFor()
  await page.getByAltText('Reference image').evaluate((image: HTMLImageElement) => image.decode())
  await phoneSizes()
  await page.getByRole('button', { name: /Review feed/ }).click()
  await worker.evaluate(async (id) => {
    const { clients } = globalThis as typeof globalThis & {
      clients: {
        matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<Window[]>
      }
    }
    for (const c of await clients.matchAll({ type: 'window', includeUncontrolled: true }))
      c.postMessage({ open: 'task/' + id })
  }, store.state.tasks![0].id)
  await page.getByRole('log').waitFor()
  await page.getByRole('button', { name: /Review feed/ }).click()
  await click('Reply')
  await attach()
  await page.getByLabel('Reply', { exact: true }).fill('Blue')
  await page.getByLabel('Reply', { exact: true }).press('Control+Enter')
  await page
    .getByRole('button', { name: /View change/ })
    .last()
    .click()
  await click('Feedback')
  await click('Mark a region on the screenshot')
  await phoneSizes()
  await click('Attach to chat')
  await page.getByLabel('Reply', { exact: true }).fill('Fix marked area')
  await click('Send reply')
  await page.getByText('Marked screenshot · v1').waitFor()
  await page.getByRole('button', { name: /v2.*View change/ }).click()
  assert.equal(head(), base)
  assert.equal(store.state.tasks?.length, 1)
  assert.ok(store.state.taskSessions?.[store.state.tasks[0].id])
  assert.equal(store.state.tasks[0].messages.filter((m) => !m.review && !!m.attachment).length, 2)
  assert.equal(store.state.runs[1].status, 'revised')
  assert.equal(store.state.runs[0].region?.device, 'mobile')
  await phoneSizes()
  await click('Chat')
  await page.getByText('Which color?', { exact: true }).waitFor()
  await page.setViewportSize({ width: 1320, height: 850 })
  await click('Split view')
  await button('Approve').waitFor()
  await page.getByRole('log').waitFor()
  const divider = page.getByRole('separator', { name: 'Chat width' })
  const review = await page.getByRole('region', { name: 'Change review' }).boundingBox()
  const chat = await page.getByRole('log').boundingBox()
  assert.ok(review && chat && review.x + review.width < chat.x)
  assert.equal(await page.locator('aside').count(), 0)
  assert.equal(await divider.getAttribute('aria-valuenow'), '50')
  await divider.press('ArrowLeft')
  assert.equal(await divider.getAttribute('aria-valuenow'), '52')
  await fits(page)
  const handle = await divider.boundingBox()
  assert.ok(handle && handle.height > 600)
  await page.mouse.move(handle.x + 4, handle.y + 120)
  await page.mouse.down()
  await page.mouse.move(880, handle.y + 120)
  await page.mouse.up()
  assert.equal(await divider.getAttribute('aria-valuenow'), '33')
  await divider.dblclick()
  assert.equal(await divider.getAttribute('aria-valuenow'), '50')
  await click('Chat history')
  const search = page.getByRole('searchbox', { name: 'Search chats' })
  await search.fill('not a conversation')
  await page.getByText('No matching chats').waitFor()
  await search.fill('Which color')
  await page
    .getByRole('group', { name: 'Chat history' })
    .getByRole('button', { name: /Ask first/ })
    .click()
  const reply = page.getByLabel('Reply', { exact: true })
  await reply.fill('What changed?')
  await click('Review')
  assert.equal(await page.getByRole('log').count(), 0)
  await click('Chat')
  assert.equal(await reply.inputValue(), 'What changed?')
  await click('Review')
  await phoneSizes()
  // Another installed agent cannot take over this thread when its agent disappears.
  const codex = binaries.codex
  binaries.codex = ''
  await page.reload()
  await click('Review')
  await click('Feedback')
  await button('Save feedback').waitFor()
  assert.equal(await button('Send to Claude Code').count(), 0)
  assert.equal(await button('Send to Codex').count(), 0)
  await close()
  // A phone can still read reviews without an agent, but only the Mac can reimport.
  const claude = binaries.claude
  binaries.claude = ''
  const version = p.version
  p.version = 'changed'
  await page.reload()
  await click('Review')
  await page.getByText('Project settings changed. Import a new revision on the Mac.').waitFor()
  assert.equal(await button('Recheck').count(), 0)
  assert.equal(await button('Approve').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Settings', exact: true }).count(), 1)
  await fits(page)
  p.version = version
  binaries.claude = claude
  binaries.codex = codex
  await page.reload()
  await click('Review')
  await click('Approve')
  await button('Merge locally').waitFor()
  assert.equal(head(), base)
  await click('Merge locally')
  await page.getByText('Merged locally').waitFor()
  assert.equal(head(), store.state.runs[0].candidate)
  await click('Chat')
  await reply.fill('What changed?')
  await click('Send reply')
  await page.getByText('The heading changed.', { exact: true }).waitFor()
  assert.equal(store.state.tasks.length, 1)
  await click('Chats')
  await page
    .getByRole('main')
    .getByRole('button', { name: /Ask first/ })
    .click()
  await page.getByText('The heading changed.', { exact: true }).waitFor()
  await click('New chat')
  const modal = page.getByRole('main')
  await modal.getByLabel('Coding agent').selectOption('claude')
  assert.ok(await button('Send task').isDisabled())
  await modal.getByRole('button', { name: 'Autopilot', exact: true }).click()
  assert.ok(await modal.getByRole('radio', { name: 'Focused' }).isChecked())
  assert.ok(await button('Start Autopilot').isEnabled())
  await modal.getByRole('radio', { name: 'Open-ended' }).check()
  await modal.getByLabel('Initial request (optional)').fill('Hang')
  await modal.getByLabel('Change limit').fill('2')
  await phoneSizes()
  await click('Start Autopilot')
  await button('Stop task').waitFor()
  await page.getByRole('button', { name: /Review feed/ }).click()
  assert.equal(store.state.autopilots?.[0].mode, 'open-ended')
  await click('Stop Autopilot')
  await page.getByText(/Autopilot stopped/).waitFor()
  assert.equal(store.state.tasks[0].status, 'stopped')
  await click('New chat')
  await modal.getByRole('button', { name: 'Autopilot', exact: true }).click()
  await modal.getByLabel('Change limit').fill('1')
  await click('Start Autopilot')
  await modal.getByText(/The page title is ambiguous/).waitFor()
  await modal.getByRole('button', { name: 'Autopilot', exact: true }).click()
  const progress = page.getByRole('dialog')
  await progress.getByText('Focused · Clarify the heading').waitFor()
  await progress.getByText('The page title is ambiguous.').waitFor()
  await progress.getByText(/Change limit reached/).waitFor()
  await phoneSizes()
  await close()
  await click('Revoke', mac)
  await button('Pair this phone').waitFor()
  assert.equal(await page.getByText('Which color?').count(), 0)
  assert.deepEqual(errors, [])
})

test('desktop review pane centers each card and advances one review per wheel gesture', async (t) => {
  const { root, store, branch, review } = setup(t)
  for (const name of ['First', 'Second', 'Third']) await review(branch(name, name))
  const tasks = new Tasks(store, mockAgents(root))
  let local = api(store, 0)
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => local.fetch(req) })
  t.after(() => {
    tasks.shutdown()
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  local = api(store, address.port, { tasks })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(5000)
  await page.goto('http://127.0.0.1:' + address.port)
  const pane = page.locator('.inbox')
  await pane.getByRole('article').nth(2).waitFor()
  async function centered(index: number) {
    await page.waitForFunction((i) => {
      const pane = document.querySelector('.inbox')!.getBoundingClientRect()
      const post = document.querySelectorAll('.inbox .post')[i]
      const top = post.querySelector('.viewer')!.getBoundingClientRect().top
      const bottom = post.querySelector('.proof')!.getBoundingClientRect().bottom
      return Math.abs(top + bottom - pane.top - pane.bottom) < 3
    }, index)
  }
  const navigation = page.getByRole('group', { name: 'Review navigation' })
  await centered(0)
  await navigation.getByText('1 / 3').waitFor()
  assert.ok(await navigation.getByRole('button', { name: 'Previous review' }).isDisabled())
  const bar = await page.locator('.workspace-bar').boundingBox()
  const bounds = await pane.boundingBox()
  const arrows = await navigation.boundingBox()
  assert.ok(bar && bounds && arrows)
  assert.equal(bounds.y, bar.y + bar.height)
  assert.ok(arrows.y >= bounds.y && arrows.height > arrows.width)
  const controls = await pane.locator('.controls').first().boundingBox()
  assert.ok(controls && controls.x + controls.width <= arrows.x)
  assert.ok(Math.abs(arrows.x + arrows.width - bounds.x - bounds.width) < 20)
  const post = pane.locator('.post').first()
  const preview = await post.locator('.media').boundingBox()
  const actions = post.locator('.viewer .actions button')
  const firstAction = await actions.first().boundingBox()
  const lastAction = await actions.last().boundingBox()
  assert.ok(preview && firstAction && lastAction)
  assert.ok(Math.abs(lastAction.y + lastAction.height - (preview.y + preview.height)) < 1)
  assert.ok(firstAction.y >= arrows.y + arrows.height)
  // Scroll in the pane gutter, outside the independently scrollable diff.
  await page.mouse.move(bounds.x + 5, 400)
  await page.mouse.wheel(0, 100)
  await page.mouse.wheel(0, 900)
  await centered(1)
  await navigation.getByText('2 / 3').waitFor()
  assert.deepEqual(await navigation.boundingBox(), arrows)
  await page.mouse.wheel(0, -1)
  await centered(0)
  await pane.evaluate((el) => {
    for (let i = 0; i < 2; i++)
      el.dispatchEvent(
        new WheelEvent('wheel', {
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          deltaY: 1,
          cancelable: true,
        }),
      )
  })
  await centered(2)
  await page.keyboard.press('ArrowUp')
  await centered(1)
  await page.keyboard.press('ArrowUp')
  await centered(0)
  await page.getByRole('button', { name: 'Next review' }).click()
  await centered(1)
  await page.keyboard.press('ArrowDown')
  await centered(2)
  await navigation.getByText('3 / 3').waitFor()
  assert.ok(await navigation.getByRole('button', { name: 'Next review' }).isDisabled())
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const [label, target] of [
    ['Previous review', 1],
    ['Next review', 2],
  ] as const) {
    const duration = await page.getByRole('button', { name: label }).evaluate((button, i) => {
      if (!(button instanceof HTMLButtonElement)) throw Error('Expected a review button')
      button.click()
      return document.querySelectorAll('.inbox .post')[i].getAnimations()[0]?.effect?.getTiming()
        .duration
    }, target)
    assert.equal(duration, 200)
    await centered(target)
  }
  const wheelDuration = await pane.evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, cancelable: true }))
    return el.querySelectorAll('.post')[1].getAnimations()[0]?.effect?.getTiming().duration
  })
  assert.equal(wheelDuration, 200)
  await centered(1)
})
