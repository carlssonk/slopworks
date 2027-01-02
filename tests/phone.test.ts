import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:http'
import { api } from '../server/api.ts'
import { Phone } from '../server/phone.ts'
import { Tasks } from '../server/tasks.ts'
import { setup } from './review-fixture.ts'
import { mockAgents, waitTask } from './task-fixture.ts'

const origin = 'https://phone.example.test'
function fixture(t: TestContext, quick = false) {
  const f = setup(t)
  const deliveries: string[] = []
  const binary = join(f.root, 'mock-cloudflared')
  writeFileSync(
    binary,
    '#!/bin/sh\necho "  https://sample-quick.trycloudflare.com   " >&2\nexec sleep 30\n',
    { mode: 0o700 },
  )
  const phone = new Phone(f.root, {
    port: 0,
    binary,
    origin: quick ? '' : origin,
    push: async (_, payload) => {
      deliveries.push(String(payload))
      return { statusCode: 201, body: '', headers: {} }
    },
  })
  const tasks = new Tasks(f.store, mockAgents(f.root), (e) => {
    void phone.notify(e)
  })
  const desktop = api(f.store, 5000, { phone, tasks })
  const mobile = api(f.store, 5000, { phone, tasks, remote: true })
  const local = 'http://127.0.0.1:5000'
  function post(path: string, body: object, remote: boolean, cookie = '', source?: string) {
    const base = remote ? (phone.origin ?? origin) : local
    return (remote ? mobile : desktop).request(base + '/api/' + path, {
      method: 'POST',
      headers: {
        host: new URL(base).host,
        origin: source ?? base,
        'content-type': 'application/json',
        cookie,
      },
      body: JSON.stringify(body),
    })
  }
  async function manage(body: object) {
    const r = await post('phone', body, false)
    assert.equal(r.status, 200)
    return r.json() as Promise<ReturnType<Phone['status']> & { code: string; qr: string }>
  }
  const get = (path: string, cookie = '', host = 'phone.example.test', tag = '') =>
    mobile.request(origin + path, { headers: { host, cookie, 'if-none-match': tag } })
  async function pair(code: string) {
    const res = await post('phone/pair', { code, name: 'iPhone' }, true)
    assert.equal(res.status, 200)
    const cookie = res.headers.get('set-cookie')!
    assert.match(cookie, /^__Host-slopworks=/)
    for (const attr of ['Secure', 'HttpOnly', 'Path=/', 'SameSite=Strict'])
      assert.ok(cookie.includes(attr))
    return cookie.split(';')[0]
  }
  t.after(() => {
    phone.shutdown()
    tasks.shutdown()
  })
  return { ...f, desktop, phone, deliveries, tasks, post, manage, get, pair }
}

test('the dedicated gateway requires a one-use code and exact host and origin, even for review media', async (t) => {
  const { root, phone, post, manage, get, desktop, pair } = fixture(t)
  assert.equal(phone.origin, undefined)
  const { code, qr } = await manage({ action: 'pair' })
  assert.match(qr, /^data:image\/png;base64,/)
  assert.equal((await get('/')).status, 200)
  assert.equal((await get('/api/state')).status, 401)
  assert.equal((await get('/api/media/123/mobile-after.png')).status, 401)
  assert.equal((await get('/api/state', '', '127.0.0.1:5000')).status, 403)
  assert.equal(
    (await desktop.request(origin + '/api/state', { headers: { host: 'phone.example.test' } }))
      .status,
    403,
  )
  assert.equal(
    (await post('phone/pair', { name: 'iPhone', code }, true, '', 'https://bad.example')).status,
    403,
  )
  const cookie = await pair(code)
  assert.equal((await post('phone/pair', { name: 'Clone', code }, true)).status, 400)
  const response = await get('/api/state', cookie)
  assert.equal(response.status, 200)
  assert.equal(
    (await get('/api/state', cookie, undefined, response.headers.get('etag')!)).status,
    304,
  )
  const content = await response.text()
  assert(!content.includes(root))
  assert(!content.includes(code))
  assert(!readFileSync(join(root, 'phone.json'), 'utf8').includes(cookie.split('=')[1]))
  assert.equal((await get('/api/phone', cookie)).status, 403)
  assert.equal((await post('tasks', {}, true, cookie, 'https://evil.example')).status, 403)
  for (const path of [
    'phone',
    'projects',
    'projects/inspect',
    'projects/test',
    'reviews',
    'projects/x/disconnect',
    'autopilot',
  ])
    assert.equal((await post(path, {}, true, cookie)).status, 403, path)
  const device = phone.status().devices[0]
  assert.equal(device.name, 'iPhone')
  await manage({ action: 'revoke', id: device.id })
  assert.equal((await get('/api/state', cookie)).status, 401)
})
test('paired phones can start and stop real tasks, push excludes content and sign-out revokes subscriptions', async (t) => {
  const { phone, post, manage, get, pair, p, store, deliveries } = fixture(t)
  const cookie = await pair((await manage({ action: 'pair' })).code)
  const config = await get('/api/phone/notifications', cookie)
  assert.equal(config.status, 200)
  assert.match(await config.text(), /"key":"[A-Za-z0-9_-]{87}"/)
  const register = (endpoint: string) =>
    post(
      'phone/notifications',
      { subscription: { endpoint, keys: { auth: 'a'.repeat(22), p256dh: 'B'.repeat(87) } } },
      true,
      cookie,
    )
  for (const endpoint of [
    'http://127.0.0.1:5000/api/state',
    'https://localhost',
    'https://web.push.apple.com.invalid',
    'https://fcm.googleapis.com@evil.example/',
    'https://web.push.apple.com:9999/',
  ])
    assert.equal((await register(endpoint)).status, 400)
  assert.equal((await register('https://web.push.apple.com/example')).status, 200)
  const begin = await post(
    'tasks',
    { project: p.id, agent: 'codex', text: 'Ask first', autopilot: { limit: 2 } },
    true,
    cookie,
  )
  assert.equal(begin.status, 202)
  const task = store.state.tasks![0]
  await waitTask(task, 'question')
  assert.deepEqual(
    deliveries.map((d) => JSON.parse(d)),
    [{ kind: 'question', id: task.id }],
  )
  assert.equal(
    (await post('autopilot', { action: 'stop', id: task.autopilot }, true, cookie)).status,
    200,
  )
  assert.equal(task.status, 'stopped')
  assert.equal((await post('phone/signout', {}, true, cookie)).status, 200)
  assert.equal((await get('/api/state', cookie)).status, 401)
  await phone.notify({ kind: 'answer', id: task.id })
  assert.equal(deliveries.length, 1)
})
test('stable HTTPS devices survive restart only for the configured origin', async (t) => {
  const { phone, manage, root, pair, store } = fixture(t)
  const token = (await pair((await manage({ action: 'pair' })).code)).split('=')[1]
  phone.shutdown()
  const fresh = new Phone(root, { origin, port: 0 })
  t.after(() => fresh.shutdown())
  assert.equal(new Phone(root, { origin: 'https://other.example.test' }).enabled, false)
  assert.equal(fresh.enabled, true)
  await fresh.start(api(store, 0, { phone: fresh, remote: true }).fetch)
  assert.equal(fresh.device(token)?.name, 'iPhone')
  fresh.disable()
  assert.equal(fresh.enabled, false)
  assert.equal(fresh.device(token), undefined)
})
test('temporary access serves only its own host and shuts down without persistent sessions', async (t) => {
  const { phone, manage, pair } = fixture(t, true)
  const issued = await manage({ action: 'pair' })
  assert.equal(issued.origin, 'https://sample-quick.trycloudflare.com')
  const cookie = await pair(issued.code)
  const result = await new Promise<number | undefined>((resolve, reject) => {
    request(
      {
        host: '127.0.0.1',
        port: phone.listenerPort,
        path: '/api/state',
        headers: { cookie, Host: 'sample-quick.trycloudflare.com' },
      },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
      .on('error', reject)
      .end()
  })
  assert.equal(result, 200)
  await manage({ action: 'disable' })
  assert.equal(phone.listenerPort, undefined)
  assert.equal(phone.origin, undefined)
  assert.equal(phone.status().devices.length, 0)
})

test('a new code invalidates its predecessor and repeated incorrect guesses require a fresh code', async (t) => {
  const { post, manage, phone, pair } = fixture(t)
  const old = await manage({ action: 'pair' })
  const latest = await manage({ action: 'pair' })
  const attempt = async (code: string) =>
    (await post('phone/pair', { code, name: 'Unknown' }, true)).status
  assert.equal(await attempt(old.code), 400)
  for (let i = 0; i < 7; i++) assert.equal(await attempt('wrong'), 400)
  assert.equal(await attempt(latest.code), 400)
  const { code } = await manage({ action: 'pair' })
  await pair(code)
  assert.equal(phone.status().devices.length, 1)
  await manage({ action: 'disable' })
  assert.equal(phone.status().devices.length, 0)
})

test('only the Mac can grant command access, phone progress excludes CLI session and command data', async (t) => {
  const { post, manage, get, pair, p, store, root } = fixture(t)
  const cookie = await pair((await manage({ action: 'pair' })).code)
  const path = 'projects/' + p.id + '/terminal'
  const enable = { enabled: true, version: p.version }
  const body = { project: p.id, agent: 'codex', text: 'Ask first' }
  assert.equal((await post(path, enable, true, cookie)).status, 403)
  assert.equal((await post('tasks', { ...body, terminal: true }, true, cookie)).status, 400)
  assert.equal((await post(path, { ...enable, version: 'old' }, false)).status, 400)
  assert.equal((await post(path, enable, false)).status, 200)
  assert.equal(
    (await post('tasks', { ...body, session: crypto.randomUUID() }, true, cookie)).status,
    400,
  )
  assert.equal((await post('tasks', body, true, cookie)).status, 202)
  const task = store.state.tasks![0]
  await waitTask(task, 'question')
  const session = store.state.taskSessions?.[task.id]
  assert.ok(session)
  const reply = (text: string) => post('tasks/' + task.id, { action: 'reply', text }, true, cookie)
  assert.equal((await reply('Hang')).status, 200)
  const until = Date.now() + 5000
  while (!task.activity && Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, 20))
  const state = await (await get('/api/state', cookie)).text()
  assert.match(state, /Running a command/)
  assert(!state.includes(root) && !state.includes(session) && !state.includes('sensitive command'))
  const disable = { ...enable, enabled: false }
  assert.equal((await post(path, disable, false)).status, 409)
  assert.equal((await post('tasks/' + task.id, { action: 'stop' }, true, cookie)).status, 200)
  assert.equal(task.status, 'stopped')
  assert.equal((await post(path, disable, false)).status, 200)
  assert.equal((await reply('Blue')).status, 400)
  assert.equal(store.state.runs.length, 0)
})
