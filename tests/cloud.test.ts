import { planned } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness } from './cloud-harness.ts'
import { blob, git } from '../server/git.ts'

test('private Worker reviews and redirects a real candidate, then publishes only the approved SHA', async (t) => {
  const h = await harness()
  t.after(h.close)
  assert.equal((await fetch(h.url + '/')).status, 403)
  assert.equal((await fetch(h.url + '/index.html')).status, 403)
  assert.equal((await fetch(h.url + '/api/state')).status, 403)
  const headers = { 'cf-access-jwt-assertion': h.jwt }
  const home = await fetch(h.url + '/?from=login', { headers, redirect: 'manual' })
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type') ?? '', /^text\/html/)
  assert.match(await home.text(), /<title>Slopworks/)
  assert.equal((await fetch(h.url + '/assets/missing.js', { headers })).status, 404)
  assert.equal((await h.request('missing')).status, 404)
  assert.equal((await fetch(h.url + '/assets/a.js')).status, 403)
  assert.equal(
    (await fetch(h.url + '/api/state', { headers: { authorization: 'Bearer ' + h.secrets.build } }))
      .status,
    403,
  )
  assert.equal(
    (
      await fetch(h.url + '/api/runs', {
        method: 'POST',
        headers: { 'cf-access-jwt-assertion': h.jwt },
      })
    ).status,
    403,
  )
  const initial = await h.request('state')
  const cached = () =>
    fetch(h.url + '/api/state', {
      headers: { 'cf-access-jwt-assertion': h.jwt, 'if-none-match': initial.headers.get('etag')! },
    })
  assert.equal((await cached()).status, 304)
  const base = h.head()
  const run = await h.seed()
  assert.equal((await cached()).status, 200)
  assert.equal(run.status, 'review')
  assert.equal(run.base, base)
  assert.equal(h.head(), base)
  assert.equal((await h.request('media/' + run.id + '/candidate.bundle')).status, 404)
  const media = h.url + '/api/media/' + run.id + '/mobile-after.webm'
  assert.equal((await fetch(media)).status, 403)
  const clip = await fetch(media, {
    headers: { 'cf-access-jwt-assertion': h.jwt, range: 'bytes=0-3' },
  })
  assert.equal(clip.status, 206)
  assert.equal(Buffer.from(await clip.arrayBuffer()).readUInt32BE(), 0x1a45dfa3)
  await h.api('runs/' + run.id, {
    action: 'redirect',
    reason: 'Make it orange',
    moment: { device: 'mobile', seconds: 0.6 },
  })
  await h.work()
  assert.equal(h.test.images, 1)
  const [next, old] = (await h.state()).runs
  assert.equal(next.status, 'review')
  assert.equal(old.status, 'revised')
  assert.equal(h.head(), base)
  await assert.rejects(h.api('runs/' + old.id, { action: 'approve' }))
  const votes = await Promise.all(
    [1, 2].map(() => h.request('runs/' + next.id, { action: 'approve' })),
  )
  assert.equal(votes.filter((v) => v.ok).length, 1)
  assert.equal(h.jobs.filter((j) => j.role === 'publish').length, 1)
  assert.equal((await h.state()).runs[0].status, 'publishing')
  assert.equal(
    (
      await fetch(h.url + '/jobs/' + h.jobs.at(-1)!.job + '/claim', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + h.secrets.build },
      })
    ).status,
    409,
  )
  await h.work()
  assert.equal(h.head(), next.candidate)
  assert.equal((await h.state()).runs[0].status, 'approved')
  await assert.rejects(h.work(), /409/)
})

test('cancel, lost jobs and branch movement do not grant publication', async (t) => {
  const h = await harness()
  t.after(h.close)
  await assert.rejects(h.api('projects', { path: 'unauthorized/repo' }))
  const p = await h.api('projects', { path: 'test/trails' })
  const start = () => h.api('runs', { project: p.id, goal: 'Change style' })
  const first = await start()
  assert.equal((await h.state()).runs[0].criteria, '')
  const path = h.url + '/jobs/' + h.jobs[0].job + '/'
  const headers = { authorization: 'Bearer ' + h.secrets.build }
  assert.equal((await fetch(path + 'claim', { method: 'POST', headers })).status, 200)
  assert.equal((await fetch(path + 'verifying', { method: 'POST', headers })).status, 200)
  const upload = () =>
    fetch(path + 'desktop-before.png', { method: 'PUT', body: 'test bytes', headers })
  assert.equal((await upload()).status, 200)
  assert.equal((await upload()).ok, false)
  assert.equal(
    (
      await fetch(path + 'verified', {
        method: 'POST',
        headers,
        body: JSON.stringify({ candidate: 'a'.repeat(40), checks: ['ok'], diff: 'example' }),
      })
    ).ok,
    false,
  )
  assert.equal((await h.request('media/' + first.id + '/desktop-before.png')).status, 404)
  await h.api('runs/' + first.id, { action: 'cancel' })
  assert.equal((await upload()).status, 409)
  await assert.rejects(h.work(), /409/)
  await start()
  await h.db
    .prepare("UPDATE records SET value=json_set(value,'$.deadline',0) WHERE key='job'")
    .run()
  assert.equal((await h.state()).runs[0].status, 'failed')
  await assert.rejects(h.work(), /409/)
  const { id } = await start()
  await h.work()
  const verified = (await h.state()).runs[0]
  const replaceDiff = (diff: string) =>
    h.db
      .prepare("UPDATE records SET value=json_set(value,'$.diff',?) WHERE key=?")
      .bind(diff, 'run:' + id)
      .run()
  await h.api('runs/' + id, { action: 'approve' })
  await replaceDiff('altered after review')
  await assert.rejects(h.work(), /no longer matches/)
  assert.equal(h.head(), verified.base)
  await replaceDiff(verified.diff!)
  await h.api('runs/' + id, { action: 'approve' })
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'Moved',
  )
  git(h.repo, 'push', h.remote, 'main')
  await assert.rejects(h.work(), /branch changed/)
  assert.equal(h.head(), git(h.repo, 'rev-parse', 'HEAD'))
  assert.equal((await h.state()).runs[0].status, 'review')
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /Branch changed/)
  await h.api('runs/' + id, { action: 'reject', reason: 'Old base' })
  assert.equal((await h.state()).runs[0].status, 'rejected')
})

test('A remote approval queues fresh verification on the confirmed branch without calling the second builder again', async (t) => {
  const h = await harness()
  t.after(h.close)
  const first = await h.seed()
  await h.api('runs', {
    goal: 'Change main heading',
    criteria: 'Sample entry',
    project: first.project,
  })
  await h.work(undefined, async (p, _r, base) => ({
    'index.html': blob(p.path, base, 'index.html')
      .toString()
      .replace('color: #193e35;', 'color: #ad1457;'),
  }))
  const [other] = (await h.state()).runs
  await h.api('runs/' + first.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), first.candidate)
  assert.equal(h.jobs.length, 4)
  await assert.rejects(h.api('runs/' + other.id, { action: 'approve' }))
  await h.work(undefined, async () => {
    throw Error('Must only replay checked edits')
  })
  const [fresh] = (await h.state()).runs
  assert.equal(fresh.status, 'review', fresh.error)
  assert.equal(fresh.base, first.candidate)
  assert.deepEqual(fresh.dependsOn, [first.id])
  assert.equal(fresh.parent, other.id)
  assert.equal(h.head(), first.candidate)
  await h.api('runs/' + fresh.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), fresh.candidate)
})

test('hosted code-only review skips media and still publishes only the approved bundle', async (t) => {
  const h = await harness()
  t.after(h.close)
  const path = 'test/trails'
  const { profile, base } = await h.api('projects/inspect', { path })
  profile.runner = { kind: 'cli', command: [] }
  const p = await h.api('projects', { path, profile, base })
  await h.api('runs', { project: p.id, goal: 'Change markup', criteria: '' })
  await h.work()
  const [run] = (await h.state()).runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.verification?.media, 'none')
  assert.equal(h.head(), base)
  assert.equal((await h.request('media/' + run.id + '/desktop-after.png')).status, 404)
  await h.api('runs/' + run.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), run.candidate)
})

test('a hosted visual assessment preserves a manual criterion without requesting a synthetic demo', async (t) => {
  const h = await harness()
  t.after(h.close)
  const project = await h.api('projects', { path: 'test/trails' })
  await h.api('runs', {
    project: project.id,
    goal: 'Update comments',
    criteria: '',
    layers: planned,
  })
  const goal = 'Review the new explanation'
  let calls = 0
  const builder: import('../server/builder.ts').Builder = async (p, _r, base) => ({
    'index.html': blob(p.path, base, 'index.html').toString() + '<!-- describe page -->',
  })
  builder.ask = async () => {
    calls++
    return JSON.stringify([{ label: goal, interactive: false, manual: true }])
  }
  await h.work(undefined, builder)
  const [run] = (await h.state()).runs
  assert.equal(calls, 1)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.verification?.manual, goal)
  assert.equal(run.feature, undefined)
  assert.ok(run.verification?.observations.some((o) => o.after?.value === 'Identical'))
  assert.equal(h.head(), run.base)
})
