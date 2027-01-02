import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { request, type IncomingMessage } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { readPhoneSite, siteFile } from '../server/phone-site.ts'
import { join, resolve } from 'node:path'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { Miniflare, convertV4MiniflareOptions, Response as Reply } from 'miniflare'
import { chromium } from 'playwright'
import { getRequestListener, serve } from '@hono/node-server'
import { once } from 'node:events'
import { phoneHTTPS } from './phone-https.ts'
import { api } from '../server/api.ts'
import { Phone } from '../server/phone.ts'
import { Tasks } from '../server/tasks.ts'
import { setup } from './review-fixture.ts'
import { mockAgents } from './task-fixture.ts'

const origin = 'https://reviews.example.test'
const assertion = 'cf-access-jwt-assertion'

async function fixture(t: TestContext, f = setup(t), origin = 'https://reviews.example.test') {
  const { root, store } = f
  const site = {
    SLOPWORKS_URL: origin,
    ACCESS_TEAM: 'test-' + crypto.randomUUID(),
    ACCESS_AUD: 'reviews',
    OWNER_EMAIL: 'owner@example.test',
  }
  const issuer = 'https://' + site.ACCESS_TEAM + '.cloudflareaccess.com'
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const certs = { keys: [{ ...(await exportJWK(publicKey)), kid: 'owner' }] }
  const keysURL = issuer + '/cdn-cgi/access/certs'
  function login(email = 'Owner@example.test', audience = 'reviews', expiry = '1h', team = issuer) {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'owner' })
      .setJti(crypto.randomUUID())
      .setIssuer(team)
      .setAudience(audience)
      .setExpirationTime(expiry)
      .sign(privateKey)
  }
  const jwt = await login()
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) =>
    String(input) === keysURL ? Response.json(certs) : realFetch(input, init),
  )
  const phone = new Phone(root, { site, port: 0 })
  const tasks = new Tasks(store, mockAgents(root))
  const desktop = api(store, 5000, { phone, tasks })
  const mobile = api(store, 5000, { phone, tasks, remote: true })
  const manage = (action: string, id?: string) =>
    desktop.request('http://127.0.0.1:5000/api/phone', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:5000',
        origin: 'http://127.0.0.1:5000',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action, id }),
    })
  const assets = join(root, 'assets')
  cpSync('dist', assets, { recursive: true })
  const forwarded: { url: string; headers: Headers }[] = []
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      modules: true,
      scriptPath: '.slopworks-cloud/phone-bundle/phone.js',
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['fetch_redirect_error'],
      bindings: site,
      assets: {
        directory: assets,
        binding: 'ASSETS',
        run_worker_first: true,
        assetConfig: { html_handling: 'none' },
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
      },
      outboundService: async (req) =>
        req.url === keysURL ? Reply.json(certs) : new Reply(null, { status: 403 }),
      serviceBindings: {
        MAC: async (req) => {
          if (!phone.listenerPort) return new Reply(null, { status: 502 })
          const headers = new Headers(Object.fromEntries(req.headers))
          headers.set('host', new URL(req.url).host)
          forwarded.push({ url: req.url, headers })
          // Only the private network is simulated. Exercise the real
          // loopback listener with the host chosen by the Worker.
          const body = req.body ? await req.text() : undefined
          const r = await new Promise<IncomingMessage>((resolve, reject) => {
            request(
              {
                hostname: '127.0.0.1',
                port: phone.listenerPort,
                path: new URL(req.url).pathname,
                method: req.method,
                headers: Object.fromEntries(headers),
              },
              resolve,
            )
              .on('error', reject)
              .end(body)
          })
          return new Reply(r.statusCode === 304 || req.method === 'HEAD' ? null : await buffer(r), {
            status: r.statusCode,
            headers: r.headers as Record<string, string>,
          })
        },
      },
    }),
  )
  t.after(async () => {
    await mf.dispose()
    phone.shutdown()
    await tasks.shutdown()
    for (const controller of store.active.values()) controller.abort()
  })
  const get = (path: string, token = jwt, headers = {}) =>
    mf.dispatchFetch(origin + '/mac' + path, {
      headers: { [assertion]: token, ...headers },
      redirect: 'manual',
    })
  const post = (
    path: string,
    token = jwt,
    from = origin,
    body = {},
    contentType = 'application/json',
  ) =>
    mf.dispatchFetch(origin + '/mac/api/' + path, {
      method: 'POST',
      headers: { [assertion]: token, origin: from, 'content-type': contentType },
      body: JSON.stringify(body),
      redirect: 'manual',
    })
  return { ...f, mf, phone, tasks, manage, mobile, get, post, forwarded, jwt, site, login }
}

test('the site and Mac independently require a signed Access session for one owner, including assets and media', async (t) => {
  const { get, post, phone, manage, jwt, site, login, mobile, forwarded, root, mf } =
    await fixture(t)
  assert.equal(phone.origin, undefined)
  assert.equal(phone.status().signIn, origin + '/mac/')
  assert.equal((await manage('pair')).status, 400)
  assert.equal((await get('')).headers.get('location'), origin + '/mac/')
  assert.equal((await get('/')).status, 200)
  const discover = await mf.dispatchFetch(origin + '/mac/', {
    method: 'HEAD',
    headers: { [assertion]: jwt },
  })
  assert.equal(discover.status, 200)
  assert.equal(discover.headers.get('x-slopworks-feed'), 'mac')
  assert.equal((await get('/api/state')).status, 503)
  assert.equal((await manage('enable')).status, 200)
  assert.equal(phone.status().pairingExpires, undefined)
  assert.equal(new Phone(root, { origin }).enabled, false)
  assert.equal(new Phone(root, { site: { ...site, ACCESS_AUD: 'new' } }).enabled, false)
  assert.equal(new Phone(root, { site }).enabled, true)
  const direct = (token: string) =>
    mobile.request(origin + '/api/state', {
      headers: {
        host: new URL(origin).host,
        [assertion]: token,
        'cf-access-authenticated-user-email': site.OWNER_EMAIL,
        cookie: '__Host-slopworks=spoof',
      },
    })
  const invalid = [
    '',
    'bad',
    await login('someone@example.test'),
    await login(undefined, 'other'),
    await login(undefined, undefined, '-1m'),
    await login(undefined, undefined, '5m', 'https://other.example.test'),
  ]
  for (const token of invalid) {
    assert.equal((await direct(token)).status, 401)
    for (const path of ['/', '/sw.js', '/api/state', '/api/media/123/mobile-before.png']) {
      const r = await get(path, token, { 'cf-access-authenticated-user-email': site.OWNER_EMAIL })
      assert.equal(r.status, 403, path)
      assert.match(r.headers.get('cache-control')!, /no-store/)
    }
  }
  assert.equal(
    (await mf.dispatchFetch('https://other.example.test/mac/', { headers: { [assertion]: jwt } }))
      .status,
    404,
  )
  assert.equal(
    (await mf.dispatchFetch(origin + '/', { headers: { [assertion]: jwt } })).status,
    404,
  )
  for (const path of ['phone/pair', 'phone', 'projects', 'projects/inspect', 'reviews'])
    assert.equal((await post(path)).status, 403)
  assert.equal((await post('tasks', jwt, 'https://evil.example.test')).status, 403)
  assert.equal((await post('tasks', jwt, origin, {}, 'text/plain')).status, 403)
  assert.equal(forwarded.length, 0)
  assert.equal((await post('tasks')).status, 401)
  const r = await get('/api/state', jwt, {
    cookie: 'other=secret',
    authorization: 'Bearer credential',
    'user-agent': 'iPhone',
  })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('set-cookie'), null)
  const payload = await r.text()
  assert.match(payload, /"emailLogin":true/)
  assert(!payload.includes(root))
  assert(!payload.includes(jwt))
  assert(!payload.includes(site.OWNER_EMAIL))
  assert.equal(forwarded.at(-1)?.url, 'http://reviews.example.test/api/state')
  for (const key of ['authorization', 'cookie', 'cf-access-authenticated-user-email'])
    assert.equal(forwarded.at(-1)?.headers.get(key), null)
  const tag = r.headers.get('etag')
  assert(tag)
  assert.equal((await get('/api/state', jwt, { 'if-none-match': tag })).status, 304)
  const device = phone.status().devices[0]
  assert.equal(device.name, 'iPhone')
  assert.equal((await manage('revoke', device.id)).status, 200)
  assert.equal((await get('/api/state')).status, 401)
  phone.shutdown()
  assert.equal((await manage('enable')).status, 200)
  assert.equal((await get('/api/state')).status, 401)
  assert(!readFileSync(join(root, 'phone.json'), 'utf8').includes(jwt))
  const next = await login()
  assert.equal((await get('/api/state', next)).status, 200)
  assert.equal((await post('phone/signout', next)).status, 200)
  assert.equal((await get('/api/state', next)).status, 401)
  assert.equal((await manage('disable')).status, 200)
  assert.equal(phone.enabled, false)
  assert.equal((await get('/api/state', next)).status, 503)
  assert.equal((await manage('enable')).status, 200)
  assert.equal((await get('/api/state', next)).status, 401)
  assert.equal((await get('/api/state', await login())).status, 200)
})

test('a fresh mobile browser opens the Mac feed without pairing, reconnects and sends a task', async (t) => {
  const f = setup(t)
  const errors: string[] = []
  const { origin, args } = await phoneHTTPS(
    t,
    f.root,
    getRequestListener(async (req) => {
      const url = new URL(req.url)
      if (url.pathname === '/cdn-cgi/access/logout') return new Response('Signed out of Access.')
      if (!url.pathname.startsWith('/mac/')) {
        errors.push('Request outside the Mac feed: ' + url.pathname)
        return new Response(null, { status: 404 })
      }
      // Emulate Access at the HTTPS boundary. Subrequests, including the
      // install manifest and service worker, must carry the session cookie.
      const session = /(?:^|; )CF_Authorization=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1]
      if (!session) return Response.redirect(origin + '/login', 302)
      const headers = new Headers(req.headers)
      headers.set(assertion, session)
      const r = await mf.dispatchFetch(origin + url.pathname, {
        method: req.method,
        headers: Object.fromEntries(headers),
        body: req.body ? await req.text() : undefined,
        redirect: 'manual',
      })
      return new Response(r.body ? await r.arrayBuffer() : null, {
        status: r.status,
        headers: Object.fromEntries(r.headers),
      })
    }),
  )
  const { phone, tasks, jwt, mf, store, login, p, head } = await fixture(t, f, origin)
  const before = head()
  delete p.runner
  const browser = await chromium.launch({ args })
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(15000)
  const signIn = (value: string) =>
    page.context().addCookies([
      {
        name: 'CF_Authorization',
        value,
        url: origin,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ])
  await signIn(jwt)
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  await page.goto(origin + '/mac/')
  await page.getByText('Can’t reach your Mac').waitFor()
  const cdp = await page.context().newCDPSession(page)
  const manifest = await cdp.send('Page.getAppManifest')
  assert.equal(manifest.url, origin + '/mac/manifest.webmanifest')
  assert.deepEqual(manifest.errors, [])
  assert.equal(manifest.manifest?.id, origin + '/mac/')
  assert.equal(manifest.manifest?.startUrl, origin + '/mac/')
  assert.equal(manifest.manifest?.scope, origin + '/mac/')
  let desktop = api(store, 0)
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => desktop.fetch(req) })
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  desktop = api(store, address.port, { phone, tasks })
  const mac = await browser.newPage()
  await mac.goto('http://127.0.0.1:' + address.port)
  await mac.getByRole('button', { name: 'Settings', exact: true }).first().click()
  await mac.getByRole('button', { name: /Connect phone/ }).click()
  await mac.getByText(origin + '/mac/', { exact: true }).waitFor()
  await mac.getByRole('button', { name: 'Enable email sign-in' }).click()
  await mac.getByText('Email sign-in is on').waitFor()
  assert.equal(await mac.getByText('New code').count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await button('New chat').waitFor()
  assert.equal(await page.getByText('Pair this phone').count(), 0)
  await page.getByLabel('Task', { exact: true }).fill('Ask first')
  await button('Send task').click()
  await page.getByText('Which color?', { exact: true }).first().waitFor()
  assert.equal(store.state.tasks?.length, 1)
  assert.match(page.url(), /\/mac\/#task\//)
  await page.reload()
  await page.getByText('Which color?', { exact: true }).first().waitFor()
  assert.equal(phone.status().devices.length, 1)
  await page.getByLabel('Reply', { exact: true }).fill('Blue')
  await button('Send reply').click()
  await page
    .getByRole('button', { name: /View change/ })
    .last()
    .click({ timeout: 30000 })
  await button('Approve').waitFor()
  await page.waitForFunction(() =>
    [...document.images].some(
      (image) => image.src.includes('/mac/api/media/') && image.naturalWidth > 0,
    ),
  )
  assert.equal(head(), before)
  await mac.getByRole('button', { name: 'End session' }).click()
  await mac.getByRole('button', { name: 'End session' }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await button('Sign in again').waitFor()
  assert.equal(await page.getByText('Which color?').count(), 0)
  assert.equal(await button('Approve').count(), 0)
  await signIn(await login())
  await page.goto(origin + '/mac/')
  await page.getByRole('button', { name: /Review feed/ }).click()
  await button('Approve').waitFor()
  await page.context().clearCookies()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await button('Sign in again').waitFor()
  assert.equal(await button('Approve').count(), 0)
  await signIn(await login())
  await button('Sign in again').click()
  await button('Settings').click()
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active)
  assert.equal(
    await page.evaluate(async () => (await navigator.serviceWorker.ready).scope),
    origin + '/mac/',
  )
  await button('Sign out').click()
  await page.getByText('Signed out of Access.').waitFor()
  // Clearing a cookie does not revoke the previous signed assertion.
  // Signing out explicitly ends just the replacement session on the Mac.
  assert.equal(phone.status().devices.length, 1)
  await mac.getByRole('button', { name: 'Turn off access' }).click()
  await mac.getByRole('button', { name: 'Enable email sign-in' }).waitFor()
  assert.equal(phone.enabled, false)
  assert.deepEqual(errors, [])
})

test('one-time configuration imports only the site and owner and leaves access off', (t) => {
  const { root } = setup(t)
  cpSync('wrangler.phone.jsonc', join(root, 'wrangler.phone.jsonc'))
  const file = join(root, siteFile)
  const settings = {
    SLOPWORKS_URL: origin,
    OWNER_EMAIL: 'owner@example.test',
    ACCESS_TEAM: 'test',
    ACCESS_AUD: 'reviews',
  }
  const service = crypto.randomUUID()
  writeFileSync(
    join(root, 'wrangler.personal.jsonc'),
    JSON.stringify({
      routes: [{ pattern: new URL(origin).host, custom_domain: true }],
      vars: { ...settings, PROJECTS: 'private/repo', GITHUB_APP_ID: '99' },
    }),
  )
  const init = () =>
    execFileSync(resolve('node_modules/.bin/tsx'), [resolve('runner/phone-init.ts'), service], {
      cwd: root,
      stdio: 'pipe',
    })
  init()
  assert.deepEqual(readPhoneSite(file), settings)
  const config = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(config.vars, settings)
  assert.deepEqual(config.routes, ['reviews.example.test/mac', 'reviews.example.test/mac/*'])
  assert.deepEqual(config.vpc_services, [{ binding: 'MAC', service_id: service }])
  assert.equal(config.workers_dev, false)
  assert.equal(config.preview_urls, false)
  assert.equal(config.assets.run_worker_first, true)
  assert.equal(statSync(file).mode & 0o077, 0)
  assert.equal(new Phone(root, { site: readPhoneSite(file) }).enabled, false)
  assert.throws(init)
  writeFileSync(file, '{"vars":{}}')
  assert.throws(() => readPhoneSite(file), /Invalid email sign-in/)
})

test('the private connector only starts on enable and passes a token file without exposing its contents', async (t) => {
  const { root, store } = setup(t)
  const site = {
    SLOPWORKS_URL: origin,
    OWNER_EMAIL: 'owner@example.test',
    ACCESS_TEAM: 'test',
    ACCESS_AUD: 'reviews',
  }
  const route = join(root, 'phone-tunnel.token')
  writeFileSync(route, 'fictitious-private-credential', { mode: 0o600 })
  const binary = join(root, 'private-connector')
  const argsFile = join(root, 'args')
  writeFileSync(binary, '#!/bin/sh\nprintf "%s\\n" "$@" > "' + argsFile + '"\nexec sleep 30\n', {
    mode: 0o700,
  })
  const managed = new Phone(root, { site, binary, port: 0 })
  t.after(() => managed.shutdown())
  assert.equal(managed.enabled, false)
  assert.equal(managed.listenerPort, undefined)
  await managed.start(api(store, 0, { phone: managed, remote: true }).fetch)
  for (let i = 0; i < 100 && !statSync(argsFile, { throwIfNoEntry: false }); i++) await delay(10)
  assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), [
    'tunnel',
    '--no-autoupdate',
    'run',
    '--token-file',
    route,
  ])
  assert.equal(JSON.stringify(managed.status()).includes('fictitious'), false)
  assert.equal(managed.enabled, true)
  managed.shutdown()
  assert.equal(managed.listenerPort, undefined)
  const restarted = new Phone(root, { site, binary, port: 0 })
  t.after(() => restarted.shutdown())
  assert.equal(restarted.enabled, true)
  await restarted.start(api(store, 0, { phone: restarted, remote: true }).fetch)
  restarted.disable()
  assert.equal(restarted.listenerPort, undefined)
  assert.equal(restarted.enabled, false)
})
