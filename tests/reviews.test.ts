import { decision } from '../server/decision.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { commit, setup, finished, client } from './review-fixture.ts'
import { git, connect, localPin } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { modify } from '../server/links.ts'
import { repoNames } from '../src/model.ts'
import { revisionHistory } from '../src/revisions.ts'
import { hasMedia, concerns } from '../src/verification.ts'
import { submission } from '../server/reviews.ts'

const approve = { action: 'approve' }

test('an external branch is pinned, checked and fast-forwarded without changing the author or following a moved ref', async (t) => {
  const { repo, p, branch, head, store, root } = setup(t)
  const base = head()
  const sha = branch()
  const run = store.submit({ project: p.id, head: 'feature/menu', base: 'main' })
  await finished(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.goal, 'Menu')
  assert.equal(run.base, base)
  assert.equal(run.candidate, sha)
  assert.match(run.diff!, /Menu/)
  assert.equal(head(), base)
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.throws(() => store.submit({ project: p.id, head: sha }), /already in the review/)
  const later = branch('other', 'Unreviewed')
  git(repo, 'branch', '-f', 'feature/menu', later)
  const resumed = new Store(root)
  resumed.decide(run.id, approve)
  assert.equal(head(), sha)
  assert.equal(git(repo, 'show', '-s', '--format=%an', 'HEAD'), 'External author')
  assert.equal(git(repo, 'rev-parse', 'feature/menu'), later)
  assert.equal(resumed.run(run.id).status, 'approved')
  assert.throws(() => resumed.decide(run.id, approve), /no longer/)
})

test('review diffs preserve significant trailing spaces and remain stable across Git display settings', async (t) => {
  const { repo, head, review, store } = setup(t)
  git(repo, 'checkout', '-b', 'docs')
  writeFileSync(join(repo, 'readme.md'), 'A hard line break  \n')
  const sha = commit(repo, 'Markdown break')
  git(repo, 'checkout', 'main')
  git(repo, 'config', 'color.diff', 'always')
  git(repo, 'config', 'diff.noprefix', 'true')
  const r = await review('docs')
  assert.match(r.diff!, /^diff --git a\/readme.md b\/readme.md/)
  assert.ok(r.diff!.endsWith('+A hard line break  '))
  git(repo, 'config', 'color.diff', 'never')
  store.decide(r.id, approve)
  assert.equal(head(), sha)
})

test('imports take explicit refs only, reject builder inputs and leave the release checkout alone', async (t) => {
  const { repo, p, branch, head, store } = setup(t)
  const base = head()
  for (const ref of [
    'HEAD',
    'HEAD^',
    'x@{1}',
    '../branch',
    '-n',
    'foo/.bar',
    'refs/heads/foo',
    'a~2',
    'a b',
    'a:c',
    'a.lock',
    'bad//name',
  ])
    assert.ok(!submission.safeParse({ project: p.id, head: ref }).success, ref)
  for (const input of [
    {},
    { head: 'missing' },
    { head: 'main' },
    { head: 'x', prompt: 'write code' },
    { head: 'x', provider: 'Claude' },
    { heads: {} },
    { head: 'x', heads: { [p.id]: 'other' } },
    { heads: { [p.id]: 'x' }, criteria: 'not supported for linked changes' },
  ])
    assert.throws(() => store.submit({ project: p.id, ...input }))
  const sha = branch()
  assert.throws(() => store.submit({ project: p.id, head: sha, base: 'other' }), /requested base/)
  assert.equal(store.state.runs.length, 0)
  git(repo, 'checkout', 'feature/menu')
  assert.equal(localPin(p).base, base)
  const r = store.submit({ project: p.id, head: sha, base })
  await finished(r)
  assert.equal(r.branch, 'main')
  assert.throws(() => store.decide(r.id, approve), /branch/)
  git(repo, 'checkout', 'main')
  store.decide(r.id, { action: 'reject' })
  assert.equal(r.status, 'rejected')
  assert.equal(head(), base)
})

test('release rejects dirty or moved branches, changed permissions, mismatched evidence and tampered refs', async (t) => {
  const { repo, p, branch, head, store, review } = setup(t)
  const base = head()
  const sha = branch()
  const run = await review(sha)
  const file = join(repo, 'extra.txt')
  writeFileSync(file, 'owner work')
  assert.throws(() => store.decide(run.id, approve), /Uncommitted/)
  assert.equal(readFileSync(file, 'utf8'), 'owner work')
  rmSync(file)
  const version = p.version
  p.version = crypto.randomUUID()
  assert.throws(() => store.decide(run.id, approve), /settings changed/)
  p.version = version
  const diff = run.diff
  run.diff = 'unrelated'
  assert.throws(() => store.decide(run.id, approve), /saved diff/)
  run.diff = diff
  git(repo, 'update-ref', 'refs/slopworks/' + run.id, base)
  assert.throws(() => store.decide(run.id, approve), /no longer matches/)
  git(repo, 'update-ref', 'refs/slopworks/' + run.id, sha)
  const previous = await review(branch('other', 'Other work'))
  store.decide(previous.id, approve)
  assert.throws(() => store.decide(run.id, approve), /branch has changed/)
  assert.equal(head(), previous.candidate)
  assert.equal(run.status, 'review')
})

test('a later deletion cannot hide a restricted file in the commits being released', async (t) => {
  const { repo, p, store, head, branch, review } = setup(t)
  const base = head()
  git(repo, 'checkout', '-b', 'unsafe')
  writeFileSync(join(repo, '.env'), 'placeholder')
  commit(repo, 'Hidden file')
  rmSync(join(repo, '.env'))
  appendFileSync(join(repo, 'index.html'), 'Safe final diff')
  commit(repo, 'Remove the transient file')
  git(repo, 'checkout', 'main')
  const bad = store.submit({ project: p.id, head: 'unsafe' })
  await finished(bad)
  assert.equal(bad.status, 'failed')
  assert.match(bad.error!, /release scope/)
  assert.equal(head(), base)
  branch('multi')
  git(repo, 'checkout', 'multi')
  writeFileSync(join(repo, 'menu.css'), 'body { color: red }')
  const sha = commit(repo, 'Style menu')
  git(repo, 'checkout', 'main')
  const run = await review('multi')
  assert.equal(run.commitCount, 2)
  store.decide(run.id, approve)
  assert.equal(head(), sha)
})

test('every file version must be text even when the final diff is readable', async (t) => {
  const { repo, p, store, head } = setup(t)
  const base = head()
  for (const [name, data] of [
    ['nul', [0, 65]],
    ['encoding', [0xfc, 0x80]],
  ] as const) {
    git(repo, 'checkout', '-b', name)
    writeFileSync(join(repo, 'index.html'), Buffer.from(data))
    commit(repo, 'Transient bytes')
    writeFileSync(join(repo, 'index.html'), '<h1>Valid UTF-8 · å</h1>')
    commit(repo, 'Text only')
    git(repo, 'checkout', 'main')
    const r = store.submit({ project: p.id, head: name })
    await finished(r)
    assert.equal(r.status, 'failed')
    assert.match(r.error!, /Binary or non-UTF-8/)
    assert.equal(head(), base)
  }
})

test('merge commits are refused before any review or release', async (t) => {
  const { repo, p, store, head, branch } = setup(t)
  const base = head()
  const sha = branch()
  git(repo, 'checkout', '-b', 'merge')
  git(
    repo,
    '-c',
    'user.email=test@example.com',
    '-c',
    'user.name=Test',
    'merge',
    '--no-ff',
    '-m',
    'Merge',
    sha,
  )
  git(repo, 'checkout', 'main')
  const r = store.submit({ project: p.id, head: 'merge' })
  await finished(r)
  assert.equal(r.status, 'failed')
  assert.match(r.error!, /linear history/)
  assert.equal(head(), base)
})

test('feedback stays local and a failed replacement leaves its previous review open', async (t) => {
  const { repo, p, store, branch, head, review } = setup(t)
  const base = head()
  const first = await review(branch())
  store.decide(first.id, { action: 'feedback', reason: 'Leave space around the menu' })
  assert.equal(first.status, 'review')
  assert.equal(store.state.runs.length, 1)
  assert.throws(
    () =>
      store.decide(first.id, {
        action: 'feedback',
        reason: 'X',
        region: { device: 'mobile', x: 0, y: 0, width: 20, height: 30 },
      }),
    /unavailable/,
  )
  git(repo, 'checkout', '-b', 'out-of-scope')
  writeFileSync(join(repo, '.env'), 'placeholder')
  commit(repo, 'Wrong file')
  git(repo, 'checkout', 'main')
  const bad = store.submit({ project: p.id, head: 'out-of-scope', parent: first.id })
  await finished(bad)
  assert.equal(bad.status, 'failed')
  assert.equal(first.status, 'review')
  const next = await review(branch('v2', 'More space'), first.id)
  assert.equal(first.status, 'revised')
  assert.equal(next.feedback, 'Leave space around the menu')
  assert.equal(next.revision, 2)
  assert.deepEqual(
    revisionHistory(first, store.state.runs).map((r) => r.id),
    [next.id, first.id],
  )
  assert.throws(() => store.decide(first.id, approve), /no longer/)
  store.decide(next.id, { action: 'reject', reason: 'Not yet' })
  assert.equal(next.reason, 'Not yet')
  assert.equal(head(), base)
})

test('project failures are shown alongside the diff and cannot become saved passing regressions', async (t) => {
  const { p, repo, head, branch, review, store } = setup(t)
  const base = head()
  p.runner = {
    kind: 'cli',
    command: [],
    check: [
      'node',
      '-e',
      "if(require('fs').readFileSync('index.html','utf8').includes('Menu'))process.exit(1)",
    ],
  }
  const run = await review(branch())
  assert.equal(hasMedia(run), false)
  assert.ok(concerns(run.verification!).some((r) => r.after?.status === 'failed'))
  assert.match(run.diff!, /Menu/)
  assert.equal(head(), base)
  assert.throws(
    () => store.decide(run.id, { action: 'approve', saveCheck: true }),
    /did not pass|verified example/,
  )
  assert.equal(git(repo, 'status', '--porcelain'), '')
})

test('linked projects check every release target before changing any of them', async (t) => {
  const { root, p, store, branch, head, repository } = setup(t)
  const second = repository('second')
  const third = repository('fixture')
  for (const dir of [second, third]) {
    const fresh = connect(dir)
    fresh.runner = { kind: 'cli', command: [] }
    const current = store.project(p.id)
    modify(
      store.state,
      p.id,
      {
        action: 'save',
        readOnly: dir === third,
        version: current.version!,
        path: dir,
        base: head(dir),
        profile: {
          name: fresh.name,
          entry: fresh.entry,
          visible: [],
          editable: [],
          repository: true,
          runner: fresh.runner,
        },
      },
      fresh,
    )
  }
  const project = store.project(p.id)
  const [a, b, c] = repoNames(project)
  project.integration = [
    'node',
    '-e',
    "for(const folder of ['product','second','fixture'])require('fs').accessSync(folder+'/index.html')",
  ]
  const base = head()
  const tip = branch()
  const secondTip = branch('update', 'Update', second)
  assert.throws(() => store.submit({ project: p.id, heads: { [c.id]: tip } }), /read-only/)
  const r = store.submit({ project: p.id, heads: { [a.id]: tip, [b.id]: 'update' } })
  await finished(r)
  assert.equal(r.status, 'review', r.error)
  assert.equal(r.repositories?.length, 3)
  assert.match(r.diff!, /Repository · second/)
  assert.match(r.checks!.join(' '), /Integration check passed/)
  const { run } = await client(t, store)
  const tree = join(root, 'second-worktree')
  git(second, 'worktree', 'add', '--detach', tree, secondTip)
  appendFileSync(join(tree, 'index.html'), 'Revision')
  const updated = commit(tree, 'Revision')
  const result = await run(tree, 'push', '--revision', r.id, '--wait', '--json')
  const revision = store.run(JSON.parse(result.stdout).id)
  assert.equal(revision.repositories?.[0].candidate, tip)
  assert.equal(revision.repositories?.[1].candidate, updated)
  assert.equal(revision.repositories?.[2].candidate, undefined)
  writeFileSync(join(third, 'note'), 'unsaved')
  assert.throws(() => store.decide(revision.id, approve), /Uncommitted/)
  assert.equal(head(), base)
  assert.notEqual(head(second), secondTip)
  rmSync(join(third, 'note'))
  store.decide(revision.id, approve)
  assert.equal(head(), tip)
  assert.equal(head(second), updated)
  assert.equal(revision.repositories?.filter((rev) => rev.published).length, 2)
})

test('a worktree can submit HEAD, retrieve feedback and return a revision through the CLI', async (t) => {
  const { root, repo, p, store, head } = setup(t)
  const { run: invoke, url } = await client(t, store)
  const base = head()
  const tree = join(root, 'external-worktree')
  git(repo, 'worktree', 'add', '-b', 'feature', tree)
  const cli = (...args: string[]) => invoke(tree, ...args)
  writeFileSync(join(tree, 'index.html'), '<h1>Worktree change</h1>')
  const sha = commit(tree, 'Worktree change')
  const { stdout } = await cli('review', '--head', 'HEAD', '--wait')
  const run = store.state.runs[0]
  assert.equal(run.project, p.id)
  assert.ok(stdout.includes(url + '/#' + run.id))
  assert.ok(stdout.includes('review ' + sha))
  const send = (path: string, body: object, origin = url) =>
    fetch(url + '/api/' + path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  assert.equal((await send('runs', { goal: 'write code' })).status, 404)
  assert.equal(
    (await send('reviews', { project: p.id, head: 'feature' }, 'https://example.com')).status,
    403,
  )
  assert.ok((await send('runs/' + run.id, { action: 'feedback', reason: 'Check the corner' })).ok)
  assert.equal(JSON.parse((await cli('feedback', run.id)).stdout).feedback.text, 'Check the corner')
  appendFileSync(join(tree, 'index.html'), '\n<div>Corner</div>')
  const next = commit(tree, 'Revision')
  await cli('--head', 'HEAD', '--revision', run.id, '--wait')
  assert.equal(run.status, 'revised')
  assert.equal(store.state.runs[0].candidate, next)
  assert.equal(head(), base)
})

test('an agent can push a detached worktree, retry, read feedback and push a revision by URL', async (t) => {
  const { root, repo, store, head, p } = setup(t)
  const { run, url } = await client(t, store)
  const tree = join(root, 'detached checkout')
  git(repo, 'worktree', 'add', '--detach', tree)
  const cli = (...args: string[]) => run(tree, ...args)
  const base = head()
  const file = join(tree, 'index.html')
  appendFileSync(file, 'New menu')
  await assert.rejects(cli('push'), /Uncommitted files/)
  assert.equal(store.state.runs.length, 0)
  assert.match(readFileSync(file, 'utf8'), /New menu/)
  const candidate = commit(tree, 'Menu')
  const [submitted, retried] = await Promise.all([cli('push', '--wait', '--json'), cli('push')])
  const first = JSON.parse(submitted.stdout)
  assert.equal(first.url, retried.stdout.trim())
  assert.equal(first.url, url + '/#' + first.id)
  assert.equal(first.status, 'review')
  assert.equal(first.title, 'Menu')
  assert.equal(first.project, p.id)
  assert.equal(first.candidate, candidate)
  assert.deepEqual(first.warnings, ['No automated checks ran.'])
  assert.ok(!('diff' in first))
  assert.equal(store.state.runs.length, 1)
  await assert.rejects(cli('push', '--expect', 'Changed criteria'), /already in the review/)
  await assert.rejects(cli('feedback', 'https://outside.example/#' + first.id), /review link/)
  await assert.rejects(cli('feedback', 'http://localhost:1/#' + first.id), /must match/)
  await assert.rejects(cli('approve', first.id), /slopworks push/)
  store.decide(first.id, { action: 'feedback', reason: 'Adjust the color' })
  const note = JSON.parse((await cli('feedback', first.url)).stdout)
  assert.equal(note.feedback.text, 'Adjust the color')
  appendFileSync(file, '<p>New color</p>')
  const update = commit(tree, 'Tweaked color')
  const args = ['push', '--revision', first.url, '--json', '--wait']
  const revision = JSON.parse((await cli(...args)).stdout)
  assert.equal(revision.candidate, update)
  assert.equal(revision.revision, 2)
  assert.equal(revision.status, 'review')
  assert.equal(store.run(first.id).status, 'revised')
  assert.equal(store.run(revision.id).feedback, 'Adjust the color')
  const retry = JSON.parse((await cli(...args)).stdout)
  assert.equal(retry.id, revision.id)
  assert.equal(store.state.runs.length, 2)
  assert.equal(head(), base)
  assert.equal(git(tree, 'status', '--porcelain'), '')
})

test('handoff context only opts in a unique writable connected repository', async (t) => {
  const { root, repo, p, store, head, repository } = setup(t)
  const { run } = await client(t, store)
  const context = async (dir: string) => JSON.parse((await run(dir, 'context', '--json')).stdout)
  const tree = join(root, 'separate worktree')
  git(repo, 'worktree', 'add', '--detach', tree)
  assert.deepEqual(await context(repo), {
    connected: true,
    handoff: true,
    project: p.id,
    repository: 'product',
    releaseBranch: 'main',
    base: head(),
    releaseCheckout: true,
    linked: false,
  })
  appendFileSync(join(tree, 'index.html'), 'uncommitted')
  assert.equal((await context(tree)).releaseCheckout, false)
  assert.equal((await context(tree)).handoff, true)
  assert.equal((await context(repository('unrelated'))).handoff, false)
  p.readOnly = true
  assert.equal((await context(tree)).handoff, false)
  p.readOnly = false
  store.state.projects.push({ ...p, id: crypto.randomUUID(), path: tree })
  assert.equal((await context(tree)).reason, 'ambiguous')
  assert.equal(store.state.runs.length, 0)
  assert.equal(git(tree, 'status', '--porcelain'), 'M index.html')
  assert.equal(git(repo, 'status', '--porcelain'), '')
})

test('agent setup is reversible, repeatable and leaves existing files alone', async (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-setup-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const setup = (...args: string[]) =>
    promisify(execFile)(process.execPath, [resolve('server/setup-agents.ts'), ...args], {
      env: { ...process.env, HOME: home, CODEX_HOME: '', CLAUDE_CONFIG_DIR: '' },
    })
  const bin = join(home, '.local/bin/slopworks')
  const codex = join(home, '.agents/skills/slopworks')
  const claude = join(home, '.claude/skills/slopworks')
  const global = join(home, '.codex/AGENTS.md')
  const override = join(home, '.codex/AGENTS.override.md')
  const memory = join(home, '.claude/CLAUDE.md')
  mkdirSync(join(home, '.codex'))
  writeFileSync(global, 'Keep my instructions')
  mkdirSync(join(home, '.claude/skills'), { recursive: true })
  writeFileSync(claude, 'keep')
  await assert.rejects(setup(), /Already in use/)
  assert.equal(readFileSync(claude, 'utf8'), 'keep')
  assert.equal(readFileSync(global, 'utf8'), 'Keep my instructions')
  assert.ok(!existsSync(bin) && !existsSync(codex))
  rmSync(claude)
  await setup()
  await setup()
  assert.match((await promisify(execFile)(bin, ['--help'])).stdout, /slopworks push/)
  for (const dir of [codex, claude])
    assert.equal(realpathSync(join(dir, 'SKILL.md')), realpathSync('skills/slopworks/SKILL.md'))
  for (const path of [global, memory]) {
    const body = readFileSync(path, 'utf8')
    assert.equal(body.split('slopworks context --json').length, 2)
    assert.match(body, /slopworks push --wait --json/)
  }
  await setup('--manual')
  assert.equal(readFileSync(global, 'utf8'), 'Keep my instructions')
  assert.ok(!existsSync(memory) && existsSync(bin))
  writeFileSync(override, 'Local override\n')
  await setup()
  assert.equal(readFileSync(global, 'utf8'), 'Keep my instructions')
  assert.match(readFileSync(override, 'utf8'), /slopworks context/)
  appendFileSync(memory, 'New preference')
  await setup('--remove')
  assert.ok(![bin, codex, claude].some(existsSync))
  assert.equal(readFileSync(override, 'utf8'), 'Local override\n')
  assert.equal(readFileSync(memory, 'utf8'), 'New preference')
})

test('push refuses unrelated worktrees and reports failed checks separately from rejected submissions', async (t) => {
  const { repo, p, store, head, repository } = setup(t)
  const { run } = await client(t, store)
  const other = repository('other')
  await assert.rejects(run(other, 'push'), /No connected project/)
  await assert.rejects(run(other, 'push', '--project', p.id), /worktree/)
  const base = head()
  p.runner = {
    kind: 'cli',
    command: [],
    check: [
      'node',
      '-e',
      "process.exit(require('node:fs').readFileSync('index.html','utf8').includes('broken')?2:0)",
    ],
  }
  git(repo, 'checkout', '-b', 'change')
  appendFileSync(join(repo, 'index.html'), 'broken')
  commit(repo, 'Failing check')
  const submitted = JSON.parse((await run(repo, 'push', '--wait', '--json')).stdout)
  assert.equal(submitted.status, 'review')
  assert.match(submitted.warnings.join(' '), /New failure/)
  writeFileSync(join(repo, '.env'), 'placeholder')
  commit(repo, 'Restricted file')
  await assert.rejects(run(repo, 'push', '--wait', '--json'), (e: Error & { stdout: string }) => {
    const report = JSON.parse(e.stdout)
    assert.equal(report.status, 'failed')
    assert.match(report.error, /release scope/)
    assert.ok(report.url.endsWith('/#' + report.id))
    return true
  })
  assert.equal(git(repo, 'rev-parse', 'main'), base)
})

test('review actions accept only their own inputs', () => {
  const moment = { device: 'mobile', seconds: 0 }
  const region = { device: 'desktop', x: 0, y: 0, width: 1, height: 1 }
  for (const input of [
    { action: 'approve', reason: 'reject' },
    { action: 'reject', saveCheck: true },
    { action: 'cancel', moment },
    { action: 'feedback', reason: '  ' },
    { action: 'feedback', reason: 'Check', region, moment },
  ])
    assert.equal(decision.safeParse(input).success, false)
  assert.deepEqual(decision.parse({ action: 'reject' }), { action: 'reject', reason: '' })
  for (const mark of [{ region }, { moment }]) {
    const input = { action: 'feedback', reason: 'Check', ...mark }
    assert.deepEqual(decision.parse(input), input)
  }
})
