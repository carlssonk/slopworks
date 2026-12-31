import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../server/git.ts'
import { bundle } from '../cloud/protocol.ts'
import { read } from '../cloud/database.ts'
import { harness } from './cloud-harness.ts'
import { repoNames } from '../src/model.ts'

type Harness = Awaited<ReturnType<typeof harness>>
const path = 'test/trails'
async function codeOnly(h: Harness) {
  const scan = await h.api('projects/inspect', { path })
  const profile = { ...scan.profile, visible: [], runner: { kind: 'cli', command: [] } }
  const p = await h.api('projects', { path, base: scan.base, profile })
  return { p, profile }
}
function move(h: Harness, branch: string, sha: string, repo = path) {
  git(h.remoteFor(repo), 'update-ref', 'refs/heads/' + branch, sha)
}
function auth(h: Harness, role: 'build' | 'publish') {
  return { authorization: 'Bearer ' + h.secrets[role] }
}
test('hosted review pins a branch with slashes, retains private visual evidence and publishes only the approved Git bundle', async (t) => {
  const h = await harness()
  t.after(h.close)
  const base = h.head()
  assert.equal((await fetch(h.url + '/api/state')).status, 403)
  const project = (await h.api('projects', { path })).id
  const sha = h.change('design/menu')
  const rows = await h.api('projects/' + project + '/branches')
  assert.deepEqual(rows[0].branches, ['design/menu'])
  const { id } = await h.api('reviews', { project, head: 'design/menu', base })
  const retry = await h.api('reviews', { project, head: 'design/menu', base })
  assert.equal(retry.id, id)
  assert.equal(h.jobs.length, 1)
  assert.equal(h.jobs[0].role, 'build')
  const claim = h.url + '/jobs/' + h.jobs[0].job + '/claim'
  assert.equal((await fetch(claim, { method: 'POST', headers: auth(h, 'publish') })).status, 400)
  assert.equal(
    (await fetch(claim, { method: 'POST', headers: { 'cf-access-jwt-assertion': h.jwt } })).status,
    403,
  )
  await h.work()
  const run = (await h.state()).runs[0]
  assert.equal(run.status, 'review')
  assert.equal(run.candidate, sha)
  assert.equal(run.base, base)
  assert.match(run.diff!, /index.html/)
  assert.equal(h.head(), base)
  const media = 'media/' + id + '/desktop-after.png'
  assert.equal((await h.request(media)).headers.get('content-type'), 'image/png')
  assert.equal((await h.request('media/' + id + '/' + bundle)).status, 404)
  assert.equal((await fetch(h.url + '/api/' + media)).status, 403)
  const state = await h.request('state')
  const tag = state.headers.get('etag')
  assert.ok(tag)
  const cached = await fetch(h.url + '/api/state', {
    headers: { 'cf-access-jwt-assertion': h.jwt, 'if-none-match': tag },
  })
  assert.equal(cached.status, 304)
  await h.api('runs/' + id, {
    action: 'feedback',
    reason: 'Check the layout',
    region: { device: 'mobile', x: 10, y: 15, width: 12, height: 15 },
  })
  assert.equal(h.jobs.length, 1)
  assert.equal((await h.state()).runs[0].changeRequest?.region?.width, 12)
  move(h, 'design/menu', h.change('later', '<!-- later -->'))
  await h.api('runs/' + id, { action: 'approve' })
  assert.equal(h.jobs[1].role, 'publish')
  assert.equal((await h.state()).runs[0].status, 'publishing')
  assert.equal(h.head(), base)
  assert.equal(
    (
      await fetch(h.url + '/jobs/' + h.jobs[1].job + '/claim', {
        method: 'POST',
        headers: auth(h, 'build'),
      })
    ).status,
    400,
  )
  await h.work()
  assert.equal(h.head(), sha)
  assert.equal((await h.state()).runs[0].status, 'approved')
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /no longer/)
})

test('hosted changes recheck the release branch at intake, decision and publication', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  const { p } = await codeOnly(h)
  const project = p.id
  const base = h.head()
  const sha = h.change()
  await assert.rejects(h.api('reviews', { project, head: sha, base: 'other' }), /requested base/)
  await assert.rejects(h.api('reviews', { project, head: 'unknown' }), /404/)
  await assert.rejects(
    h.api('reviews', { project, head: 'feature', agent: 'Claude' }),
    /nrecognized/,
  )
  const { id } = await h.api('reviews', { project, head: sha })
  await h.work()
  const advanced = h.change('other', '<!-- Other -->')
  move(h, 'main', advanced)
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /branch moved/)
  assert.equal(h.jobs.length, 1)
  move(h, 'main', base)
  await h.api('runs/' + id, { action: 'approve' })
  move(h, 'main', advanced)
  await assert.rejects(h.work(), /branch moved/)
  assert.equal(h.head(), advanced)
  assert.equal((await h.state()).runs[0].status, 'review')
  assert.match((await h.state()).runs[0].error!, /branch moved/)
  await h.api('runs/' + id, { action: 'reject' })
  assert.equal(h.head(), advanced)
})

test('cancelled imports cannot deliver, revisions retain feedback and release a linear commit range', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { p } = await codeOnly(h)
  const project = p.id
  const base = h.head()
  const first = h.change()
  const { id } = await h.api('reviews', { project, head: first })
  await h.work()
  await h.api('runs/' + id, { action: 'feedback', reason: 'More spacing' })
  git(h.repo, 'checkout', 'feature')
  appendFileSync(join(h.repo, 'index.html'), '<!-- second -->')
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-am',
    'More space',
  )
  git(h.repo, 'push', h.remote, 'HEAD:feature')
  const next = git(h.repo, 'rev-parse', 'HEAD')
  const body = { project, head: 'feature', parent: id }
  const cancelled = await h.api('reviews', body)
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /revision/)
  await h.api('runs/' + cancelled.id, { action: 'cancel' })
  await assert.rejects(h.work(), /claim/)
  assert.equal((await h.state()).runs.find((r) => r.id === id)!.status, 'review')
  const updated = await h.api('reviews', body)
  await h.work()
  const { runs } = await h.state()
  assert.equal(runs[0].feedback, 'More spacing')
  assert.equal(runs[0].candidate, next)
  assert.equal(runs[0].revision, 2)
  assert.equal(runs[0].commitCount, 2)
  assert.equal(runs.find((r) => r.id === id)!.status, 'revised')
  assert.equal(h.head(), base)
  await h.api('runs/' + updated.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), next)
})

test('linked imports keep dependencies pinned and resume a partially published release in order', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { p, profile } = await codeOnly(h)
  let current = p
  for (const name of ['test/second', 'test/third']) {
    current = await h.api('projects/' + p.id + '/repositories', {
      action: 'save',
      path: name,
      version: current.version,
      profile,
      base: h.head(name),
      readOnly: name === 'test/third',
    })
  }
  const [a, b, c] = repoNames(current)
  const base = h.head()
  const first = h.change('front', '<p>First app</p>')
  const second = h.change('back', '<p>Second app</p>', 'test/second')
  await assert.rejects(h.api('reviews', { project: p.id, heads: { [c.id]: first } }), /read-only/)
  const { id } = await h.api('reviews', {
    project: p.id,
    heads: { [a.id]: 'front', [b.id]: second },
  })
  await h.work()
  const run = (await h.state()).runs[0]
  assert.equal(run.status, 'review')
  assert.equal(run.repositories?.length, 3)
  assert.match(run.diff!, /Second app/)
  const changed = h.change('fixture', '<!--dependency-->', 'test/third')
  move(h, 'main', changed, 'test/third')
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /repository changed/)
  assert.equal(h.head(), base)
  move(h, 'main', base, 'test/third')
  await h.api('runs/' + id, { action: 'approve' })
  const [job] = (await read(h.db)).state.jobs
  assert.deepEqual(
    job.repositories?.map((x) => x.write),
    [true, true, false],
  )
  // Simulate branch protection rejecting the second push after the first landed.
  const secondRemote = h.remoteFor('test/second')
  git(secondRemote, 'config', 'receive.hideRefs', 'refs/heads/main')
  await assert.rejects(h.work(), /push failed/)
  const interrupted = (await h.state()).runs[0]
  assert.equal(interrupted.status, 'review')
  assert.equal(interrupted.repositories?.[0].published, true)
  assert.equal(interrupted.repositories?.[0].commitCount, 1)
  assert.ok(!interrupted.repositories?.[1].published)
  assert.equal(h.head(), first)
  assert.equal(h.head('test/second'), base)
  await assert.rejects(h.api('runs/' + id, { action: 'reject' }), /partial release/)
  const other = await h.api('reviews', { project: p.id, heads: { [b.id]: second } })
  await h.work()
  await assert.rejects(h.api('runs/' + other.id, { action: 'approve' }), /partial release/)
  await h.api('runs/' + other.id, { action: 'reject' })
  git(secondRemote, 'config', '--unset', 'receive.hideRefs')
  await h.api('runs/' + id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), first)
  assert.equal(h.head('test/second'), second)
  assert.equal(h.head('test/third'), base)
  assert.equal((await h.state()).runs.find((r) => r.id === id)?.status, 'approved')
})

test('a tampered or absent bundle cannot be released', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { p } = await codeOnly(h)
  const base = h.head()
  const { id } = await h.api('reviews', { project: p.id, head: h.change() })
  await h.work()
  await h.media.put(id + '/' + bundle, 'Not a Git bundle')
  await h.api('runs/' + id, { action: 'approve' })
  await assert.rejects(h.work(), /bundle/)
  assert.equal(h.head(), base)
  assert.equal((await h.state()).runs[0].status, 'review')
  await h.media.delete(id + '/' + bundle)
  await h.api('runs/' + id, { action: 'approve' })
  await assert.rejects(h.work(), /bundle/)
  assert.equal(h.head(), base)
})
