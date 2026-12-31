import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect, git } from '../server/git.ts'
import { configure, discover } from '../server/profile.ts'
import { harness } from './cloud-harness.ts'

test('a different entry detects its own checks without inspecting excluded files', (t) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'slopworks-entry-')))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  for (const [file, text] of Object.entries({
    'index.html': '<h1>Welcome</h1>',
    'other.html': '<nav>Menu</nav><script>void 0</script>',
    'cli.js': 'console.log("ready")',
    'private-key.js': 'do not read',
  }))
    writeFileSync(join(repo, file), text)
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const baseline = inspect(repo)
  assert.deepEqual(baseline.profile.visible, [])
  const alternate = inspect(repo, 'other.html')
  assert.equal(alternate.profile.entry, 'other.html')
  assert.deepEqual(alternate.profile.visible, [])
  assert.deepEqual(alternate.profile.runner, { kind: 'browser', steps: [] })
  const cli = inspect(repo, 'cli.js')
  assert.deepEqual(cli.profile.runner, {
    kind: 'cli',
    command: ['node', 'cli.js'],
    check: ['node', '--check', 'cli.js'],
  })
  assert.deepEqual(inspect(repo, 'private-key.js'), baseline)
  assert.deepEqual(inspect(repo, 'missing.html'), baseline)
})

test('detect package entry and omit dependencies and sensitive files from the scope picker', () => {
  const pkg = JSON.stringify({ name: 'report', bin: { report: './bin/report.mjs' } })
  const entries = [
    'package.json',
    'bin/report.mjs',
    'other.mjs',
    'node_modules/lib.js',
    'server.key',
    '../bad.js',
    ...Array.from({ length: 24 }, (_, i) => 'bin/file' + i + '.mjs'),
  ].map((path) => ({ path, size: 100 }))
  const scan = discover('test/tools', 'a'.repeat(40), entries, { 'package.json': pkg })
  assert.equal(scan.profile.entry, 'bin/report.mjs')
  assert.equal(scan.profile.repository, true)
  assert.deepEqual(scan.profile.editable, [])
  assert.ok(!scan.files.some((f) => ['node_modules/lib.js', 'server.key', '../bad.js'].includes(f)))
  assert.equal(scan.profile.runner?.kind, 'cli')
  assert.throws(() => configure(scan, '1', { ...scan.profile, editable: ['node_modules/lib.js'] }))
})

test('GitHub onboarding and settings use pinned discovery and owner-approved permissions', async (t) => {
  const h = await harness()
  t.after(h.close)
  const path = 'test/trails'
  const scan = await h.api('projects/inspect', { path })
  assert.equal(scan.base, h.head())
  assert.equal(scan.profile.name, 'Trail log')
  assert.deepEqual(scan.files, ['index.html'])
  assert.deepEqual(scan.profile.runner.steps, [])
  assert.ok(!('excerpts' in scan))
  assert.equal((await h.state()).projects.length, 0)
  const profile = { ...scan.profile, repository: false, editable: ['index.html'] }
  const body = { path, profile, base: scan.base }
  await assert.rejects(h.api('projects', { ...body, base: '0'.repeat(40) }), /branch changed/)
  await assert.rejects(
    h.api('projects', { ...body, profile: { ...profile, editable: ['other.html'] } }),
    /unsupported source/,
  )
  const project = await h.api('projects', body)
  assert.deepEqual(project.editable, ['index.html'])
  const branch = h.change('candidate')
  const { id } = await h.api('reviews', { project: project.id, head: branch })
  const settings = { profile: scan.profile, base: scan.base }
  const update = () => h.api('projects/' + project.id + '/settings', settings)
  await assert.rejects(update(), /verification/)
  await h.work()
  await update()
  await assert.rejects(h.api('runs/' + id, { action: 'approve' }), /settings changed/)
  assert.equal(h.head(), scan.base)
})

test('disconnect preserves history, blocks old project IDs and requires an idle project', async (t) => {
  const h = await harness()
  t.after(h.close)
  assert.equal((await fetch(h.url + '/api/projects/repositories')).status, 403)
  const connected = await h.api('projects', { path: 'test/trails' })
  const head = h.change()
  const run = await h.api('reviews', { project: connected.id, head })
  await h.work()
  const path = 'test/trails'
  const project = connected.id
  const disconnect = () => h.api('projects/' + project + '/disconnect', {})
  const submit = () => h.api('reviews', { project, head })
  await assert.rejects(disconnect(), /pending reviews/)
  await h.api('runs/' + run.id, { action: 'reject', reason: 'Change direction' })
  const next = await submit()
  await assert.rejects(disconnect(), /pending reviews/)
  await h.api('runs/' + next.id, { action: 'cancel' })
  await disconnect()
  const result = await h.state()
  assert.equal(result.projects.length, 0)
  assert.equal(result.disconnected?.[0].id, project)
  assert.equal(result.runs.find((r) => r.id === run.id)?.status, 'rejected')
  assert.equal((await h.request('media/' + run.id + '/desktop-after.png')).status, 200)
  await assert.rejects(submit(), /not connected/)
  await assert.rejects(disconnect(), /not connected/)
  const { profile, base } = await h.api('projects/inspect', { path })
  await assert.rejects(
    h.api('projects/' + project + '/settings', { profile, base }),
    /not connected/,
  )
  assert.equal((await h.api('projects', { path, profile, base })).id, project)
  assert.equal((await h.state()).disconnected?.length, 0)
  assert.equal(h.head(), base)
})
