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
  const tasks = new Tasks(store, mockAgents(root))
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
  await click('Settings', mac)
  await mac.getByRole('button', { name: /Connect phone/ }).click()
  await click('Enable pairing', mac)
  await mac.getByAltText('Scan to pair with Slopworks').waitFor()
  const code = await mac.locator('.pair-info code').first().innerText()
  assert.match(code, /^[A-F0-9-]+$/)
  await fits(mac)
  await mac.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await click('Agent setup', mac)
  await click('Enable Terminal', mac)
  await button('Disable Terminal', mac).waitFor()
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
  assert.equal(await page.getByLabel('Task mode').inputValue(), 'terminal')
  await page.getByLabel('Task mode').selectOption('limited')
  await page.getByText('File edits in a temporary copy').waitFor()
  await page.getByLabel('Task mode').selectOption('terminal')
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
  await page.getByAltText('Reference image').waitFor()
  await page.getByAltText('Reference image').evaluate((image: HTMLImageElement) => image.decode())
  await phoneSizes()
  await close()
  await worker.evaluate(async (id) => {
    const clients = (globalThis as any).clients
    for (const c of await clients.matchAll({ type: 'window', includeUncontrolled: true }))
      c.postMessage({ open: 'task/' + id })
  }, store.state.tasks![0].id)
  await page.getByRole('dialog', { name: 'Task conversation' }).waitFor()
  await close()
  await click('Reply')
  await attach()
  await page.getByLabel('Reply', { exact: true }).fill('Blue')
  await click('Send reply')
  await page
    .getByRole('button', { name: /View change/ })
    .last()
    .click()
  await click('Feedback')
  await click('Mark a region on the screenshot')
  await page.getByLabel('What should change?').fill('Fix marked area')
  await phoneSizes()
  await click('Send to Codex')
  await page.getByText('Marked screenshot · v1').waitFor()
  await page.getByRole('button', { name: /v2.*View change/ }).click()
  assert.equal(head(), base)
  assert.equal(store.state.tasks?.length, 1)
  assert.ok(store.state.taskSessions?.[store.state.tasks[0].id])
  assert.equal(store.state.tasks[0].messages.filter((m) => !m.review && !!m.attachment).length, 2)
  assert.equal(store.state.runs[1].status, 'revised')
  assert.equal(store.state.runs[0].region?.device, 'mobile')
  await phoneSizes()
  await click('Open conversation')
  await page.getByText('Which color?', { exact: true }).waitFor()
  await close()
  await click('Approve')
  await button('Merge locally').waitFor()
  assert.equal(head(), base)
  await click('Merge locally')
  await page.getByText('Merged locally').waitFor()
  assert.equal(head(), store.state.runs[0].candidate)
  await click('New task')
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Coding agent').selectOption('claude')
  await modal.getByLabel('Task', { exact: true }).fill('Hang')
  await modal.getByRole('button', { name: 'Autopilot', exact: true }).click()
  await modal.getByLabel('Change limit').fill('2')
  await phoneSizes()
  await click('Start Autopilot')
  await button('Stop task').waitFor()
  await close()
  await click('Stop Autopilot')
  await page.getByText(/Autopilot stopped/).waitFor()
  assert.equal(store.state.tasks![0].status, 'stopped')
  await click('Revoke', mac)
  await button('Pair this phone').waitFor()
  assert.equal(await page.getByText('Which color?').count(), 0)
  assert.deepEqual(errors, [])
})
