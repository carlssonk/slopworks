import { planned } from './layers.ts'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from 'playwright'
import { cpSync } from 'node:fs'
import { api } from '../server/api.ts'
import { disconnect } from '../server/projects.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, inspect, connect, blob } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { membership } from '../server/links.ts'
import { modify } from '../server/links.ts'
import { harness } from './cloud-harness.ts'
import { type Builder, buildPacket } from '../server/builder.ts'
import { repoNames, type Project } from '../src/model.ts'

function fixture(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-linked-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = ['web', 'service', 'docs'].map((key) => {
    const path = join(root, key)
    mkdirSync(path)
    writeFileSync(join(path, 'index.html'), '<h1>Original ' + key + '</h1>')
    if (key === 'web')
      writeFileSync(
        join(path, 'contract.js'),
        "const fs=require('fs'); if(fs.readFileSync('web/index.html','utf8').includes('Updated')!==fs.readFileSync('service/index.html','utf8').includes('Updated'))process.exit(1)",
      )
    git(path, 'init', '-b', 'main')
    git(path, 'add', '.')
    git(
      path,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'Initial',
    )
    return path
  })
  let changes: Record<string, string> = {
    'web/index.html': '<h1>Updated web</h1>',
    'service/index.html': '<h1>Updated service</h1>',
  }
  const packets: ReturnType<typeof buildPacket>[] = []
  const builder: Builder = async (...args) => {
    packets.push(buildPacket(...args))
    return changes
  }
  const store = new Store(join(root, 'state'), builder)
  let p = store.add(paths[0])
  for (const path of paths.slice(1)) {
    const { profile, base } = inspect(path)
    p = modify(
      store.state,
      p.id,
      membership.parse({
        action: 'save',
        profile,
        base,
        path,
        version: p.version!,
        readOnly: path === paths[2],
      }),
      false,
      connect(path, profile, base),
    )
  }
  store.save()
  const start = async (ids?: string[]) => {
    const run = store.start(p.id, 'Bring the pages up to date', '', undefined, undefined, {
      repositories: ids,
    })
    await store.execute(run)
    return run
  }
  return {
    store,
    p,
    paths,
    packets,
    start,
    root,
    builder,
    set: (value: typeof changes) => (changes = value),
  }
}
test('Linked repositories build once, verify combined snapshots and preflight all branches before a single approval', async (t) => {
  const f = fixture(t)
  const { store, p, paths, packets, start } = f
  const before = paths.map((path) => git(path, 'rev-parse', 'HEAD'))
  modify(
    store.state,
    p.id,
    { action: 'integration', command: ['node', 'web/contract.js'], version: p.version! },
    false,
  )
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  assert.equal(packets.length, 1)
  assert.deepEqual(packets[0].editable, ['web/index.html', 'service/index.html'])
  assert.match(packets[0].prompt, /Original docs/)
  assert.ok(run.checks?.some((note) => note.includes('Integration check')))
  assert.equal(run.repositories?.filter((r) => r.candidate).length, 2)
  assert.deepEqual(
    paths.map((path) => git(path, 'rev-parse', 'HEAD')),
    before,
  )
  writeFileSync(join(paths[1], 'untracked'), 'block')
  assert.throws(() => store.decide(run.id, 'approve', ''), /Uncommitted/)
  assert.equal(git(paths[0], 'rev-parse', 'HEAD'), before[0])
  rmSync(join(paths[1], 'untracked'))
  const reopened = new Store(store.dir, f.builder)
  reopened.decide(run.id, 'approve', '')
  assert.deepEqual(
    paths.map((path) => git(path, 'rev-parse', 'HEAD')),
    run.repositories!.map((r) => r.candidate ?? r.base),
  )
})
test('Selection excludes unselected sources and read-only edits fail closed', async (t) => {
  const { store, p, packets, start, set } = fixture(t)
  const [service, docs] = p.linked!
  for (const ids of [[docs.id], [service.id, service.id], ['unknown'], []])
    assert.throws(() => store.start(p.id, 'Fail', '', undefined, undefined, { repositories: ids }))
  set({ 'docs/index.html': '<h1>No</h1>' })
  assert.equal((await start()).status, 'failed')
  set({ 'service/index.html': '<h1>Changed</h1>' })
  const run = await start([service.id])
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(packets.at(-1)?.editable, ['service/index.html'])
  assert.doesNotMatch(packets.at(-1)!.prompt, /Original (web|docs)/)
  store.decide(run.id, 'approve', '')
})
test('Scheduled objectives only read and build the selected repository', async (t) => {
  const { store, p, builder, packets, paths, set } = fixture(t)
  const [service] = p.linked!
  builder.ask = async () => {
    throw Error('Unexpected discovery')
  }
  set({ 'service/index.html': '<h1>Updated service</h1>' })
  writeFileSync(join(paths[0], 'untracked'), 'unrelated checkout')
  const before = git(paths[1], 'rev-parse', 'HEAD')
  store.autonomy.control({
    action: 'create',
    settings: {
      id: crypto.randomUUID(),
      mode: 'objective',
      when: 'available',
      zone: 'UTC',
      at: '',
      connection: 'External agent',
      projects: [{ id: p.id, version: p.version }],
      repositories: [service.id],
      goal: 'Update the service heading',
    },
  })
  await store.autonomy.tick()
  assert.deepEqual(store.autonomy.data.plans[0].projects[0].files, ['service/index.html'])
  const [run] = store.state.runs
  assert.equal(run?.status, 'review', run?.error ?? store.autonomy.data.sessions[0].reason)
  assert.deepEqual(packets[0].editable, ['service/index.html'])
  assert.doesNotMatch(packets[0].prompt, /Original (web|docs)/)
  assert.equal(git(paths[1], 'rev-parse', 'HEAD'), before)
})
test('Hosted linked builds restore and verify each bundle and push only on joint approval', async (t) => {
  const h = await harness()
  t.after(h.close)
  const p: Project = await h.api('projects', { path: 'test/trails' })
  const path = 'test/second'
  const { profile, base } = await h.api('projects/inspect', { path })
  const updated: Project = await h.api('projects/' + p.id + '/repositories', {
    action: 'save',
    path,
    base,
    profile,
    readOnly: false,
    version: p.version,
  })
  const head = h.head()
  const run = await h.api('runs', {
    project: p.id,
    goal: 'Highlight hikes',
    version: updated.version,
    layers: planned,
    effort: 'auto',
  })
  const original = readFileSync(join(h.repo, 'index.html'), 'utf8')
  const builder: Builder = async (...args) => {
    assert.deepEqual(buildPacket(...args).editable, ['trails/index.html', 'second/index.html'])
    return {
      'trails/index.html': original + '<style>body{background:pink}</style>',
      'second/index.html': original + '<style>body{background:orange}</style>',
    }
  }
  const efforts: (string | undefined)[] = []
  builder.ask = async (prompt, _, effort) => {
    efforts.push(effort)
    if (prompt.includes('Before implementation'))
      return JSON.stringify([{ label: 'Use a pink background', interactive: false }])
    if (efforts.length === 2) return '[]'
    return JSON.stringify([
      { test: 1, selector: 'body', style: 'background-color', value: 'rgb(255, 192, 203)' },
    ])
  }
  await h.work(undefined, builder)
  const [review] = (await h.state()).runs
  assert.equal(review.status, 'review', review.error)
  assert.deepEqual(efforts, ['standard', 'standard', 'high'])
  assert.equal(review.autoEffort?.replanned, true)
  assert.equal(review.effort, 'standard')
  assert.equal(h.head(), head)
  assert.equal(h.head(path), base)
  await h.api('runs/' + run.id, { action: 'approve' })
  const hook = join(h.remoteFor(path), 'hooks', 'pre-receive')
  mkdirSync(join(h.remoteFor(path), 'hooks'), { recursive: true })
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  await assert.rejects(h.work())
  const [partial] = (await h.state()).runs
  assert.equal(partial.status, 'review')
  assert.ok(partial.repositories![0].published)
  assert.equal(h.head(), review.repositories![0].candidate)
  assert.equal(h.head(path), base)
  await assert.rejects(
    h.api('runs/' + run.id, { action: 'reject', reason: 'Reject partial publication' }),
    /linked review/,
  )
  rmSync(hook)
  await h.api('runs/' + run.id, { action: 'approve' })
  await h.work()
  assert.equal((await h.state()).runs[0].status, 'approved')
  assert.equal(h.head(), review.repositories![0].candidate)
  assert.equal(h.head(path), review.repositories![1].candidate)
  assert.match(blob(h.remote, h.head(), 'index.html').toString(), /pink/)
})

test('Project switcher keeps the intended target across pages, reloads and busy states', async (t) => {
  const { root, store, p, paths } = fixture(t)
  p.name = 'North Coast'
  const copy = (name: string) => {
    const dir = join(root, name)
    cpSync(paths[2], dir, { recursive: true })
    return dir
  }
  const other = store.add(copy('south'))
  other.name = 'South'
  store.save()
  let port = 0
  let app: ReturnType<typeof api>
  const server = serve({ hostname: '127.0.0.1', port, fetch: (req) => app.fetch(req) })
  await once(server, 'listening')
  port = (server.address() as any).port
  app = api(store, port)
  const browser = await chromium.launch()
  try {
    for (const width of [1280, 375]) {
      const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 862 } })
      page.setDefaultTimeout(7500)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto('http://127.0.0.1:' + port)
      const click = async (name: string) =>
        page.getByRole('button', { name, exact: true }).first().click()
      const view = async (name: string) => {
        await page.evaluate(() => document.fonts.ready)
        const { overflow, overhang } = await page.evaluate(() => {
          const d = document.querySelector('dialog')
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            overhang: d ? d.scrollWidth - d.clientWidth : 0,
          }
        })

        assert.ok(!overflow && !overhang)
        if (process.env.SLOPWORKS_SCREENSHOTS)
          await page.screenshot({
            path: '.slopworks-local/multi/' + name + width + '.png',
            fullPage: name === 'autonomy',
          })
      }

      const project = page.locator('main .objective-project strong')
      await click('Switch project · All projects')
      assert.equal(
        await page
          .getByRole('button', { name: 'All projects', exact: true })
          .getAttribute('aria-pressed'),
        'true',
      )
      const dropdown = page.getByRole('group', { name: 'Switch project' })
      const trigger = page.locator('.scope-switch')
      await dropdown.waitFor()
      assert.equal(await page.getByRole('dialog').count(), 0)
      await dropdown.locator('[aria-pressed=true]:focus').waitFor()
      const anchor = (await trigger.boundingBox())!
      const panel = (await dropdown.boundingBox())!
      assert.ok(panel.y >= anchor.y + anchor.height && panel.y < anchor.y + anchor.height + 12)
      assert.ok(panel.x >= 0 && panel.x + panel.width <= width)
      await page.keyboard.press('ArrowDown')
      assert.equal(await dropdown.locator('button:focus').getAttribute('aria-pressed'), 'false')
      await page.keyboard.press('Escape')
      await dropdown.waitFor({ state: 'hidden' })
      assert.ok(await trigger.evaluate((el) => el === document.activeElement))
      await trigger.press('ArrowDown')
      await dropdown.waitFor()
      await page.mouse.click(width - 10, 450)
      await dropdown.waitFor({ state: 'hidden' })
      await trigger.click()
      await dropdown.waitFor()
      await view('switch')
      await click('South')
      await click('Activity')
      assert.equal(await page.getByLabel('Activity scope').count(), 0)
      await click('New task')
      assert.equal(await project.innerText(), 'South')
      assert.equal(
        await page.getByRole('main').getByRole('combobox', { name: 'Project' }).count(),
        0,
      )
      await page.keyboard.press('Escape')
      await page.reload()
      await click('Switch project · South')
      await click('North Coast')
      assert.equal(await page.getByLabel('Review feed scope').count(), 0)
      await click('Projects')
      await view('projects')
      const count = width === 1280 ? 3 : 4
      await click(count + ' repositories')
      await view('repositories')
      if (width === 1280) {
        await click('Add repository')
        await page.getByLabel('Repository path').fill(copy('extras'))
        await click('Inspect project')
        await page.getByLabel('Access in North Coast').selectOption('read')
        await click('Add repository')
        assert.equal(await page.getByLabel('Access for extras').inputValue(), 'read')
      }
      await click('Done')
      await click('Edit settings')
      await page.getByText('Goals and principles', { exact: false }).first().click()
      await page.getByLabel('Project constraints').fill('Stay offline.')
      await click('Save project')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      assert.equal(store.project(p.id).instructions, 'Stay offline.')
      await click('New task')
      assert.equal(await project.innerText(), 'North Coast')
      await page.getByText('4 of 4 repositories selected').click()
      await page.getByRole('checkbox', { name: /service/ }).uncheck()
      await view('objective')
      await page.getByRole('checkbox', { name: /web/ }).uncheck()
      await page.getByLabel('What would you like to accomplish?').fill('Test targeting')
      assert.ok(await page.getByRole('button', { name: 'Start task in North Coast' }).isDisabled())
      await page.keyboard.press('Escape')
      const busy = store.start(p.id, 'Busy', '')
      await page.reload()
      await click('New task')
      assert.equal(await project.innerText(), 'North Coast')
      assert.equal(await page.getByLabel('What would you like to accomplish?').count(), 0)
      store.active.delete(busy.id)
      busy.status = 'cancelled'
      store.save()
      if (width === 375) {
        await page.reload()
        await click('Switch project · North Coast')
        await click('All projects')
        await page.reload()
        await click('New task')
        assert.equal(await page.getByLabel('What would you like to accomplish?').count(), 0)
        await view('task-project')
        await click('North Coast')
        assert.equal(await project.innerText(), 'North Coast')
        await page.getByLabel('What would you like to accomplish?').fill('Update both headings')
        await click('Start task in North Coast')
        await page
          .getByRole('button', { name: 'View diff', exact: true })
          .waitFor({ timeout: 30000 })
        assert.equal(store.state.runs[0].project, p.id)
        assert.equal(await page.locator('.scope-switch').innerText(), 'All projects')
        assert.equal(await page.locator('nav .count').innerText(), '1')
        await view('review')
        await click('View diff')
        assert.equal(await page.locator('.linked-diffs details').count(), 2)
        await click('Approve')
        await page.getByRole('button', { name: 'Approve all', exact: true }).waitFor()
        await view('approve')
        await click('Approve all')
        await page.getByRole('dialog').waitFor({ state: 'hidden' })
        assert.equal(store.state.runs[0].status, 'approved')
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
    server.close()
  }
})
for (const mode of ['standing', 'wildcard'] as const)
  test(mode + ' uses shared guidance, all enabled repositories and one review', async (t) => {
    const { store, p, builder, packets } = fixture(t)
    p.wildcard = { goals: ['Consistent page headings'], principles: ['Use clear headings'] }
    let prompt = ''
    builder.ask = async (text) => {
      prompt = text
      return JSON.stringify([
        {
          kind: 'improvement',
          goal: 'Clarify both headings',
          file: 'service/index.html',
          quote: 'Original service',
          evidence: 'The heading says Original service.',
          benefit: 'Users recognize the updated version.',
          test: 'The new heading says Updated service.',
          interactive: false,
          impact: 3,
          confidence: 3,
          risk: 1,
          effort: 1,
          ...(mode === 'wildcard' ? { principle: 1, projectGoal: 1 } : {}),
        },
      ])
    }
    store.autonomy.control({
      action: 'create',
      settings: {
        id: crypto.randomUUID(),
        mode,
        goal: mode === 'standing' ? 'Improve the heading on each page' : '',
        connection: 'External agent',
        projects: [{ id: p.id, version: p.version }],
        when: 'now',
        zone: 'UTC',
        at: '',
        minutes: 5,
      },
    })
    await store.autonomy.tick()
    const [session] = store.autonomy.data.sessions
    const [run] = store.state.runs
    assert.equal(run?.status, 'review', run?.error ?? JSON.stringify(session))
    const input = JSON.parse(prompt.split('\n').at(-1)!)
    assert.deepEqual(Object.keys(input.files), ['web/index.html', 'service/index.html'])
    assert.match(input.readOnly['docs/index.html'], /Original docs/)
    assert.deepEqual(input.projectGuidance, p.wildcard)
    assert.equal(packets.length, 1)
    assert.equal(run.repositories?.filter((rev) => rev.candidate).length, 2)
  })
test('Hosted Autopilot plans a project change using evidence from the second repository', async (t) => {
  const h = await harness()
  t.after(h.close)
  const p: Project = await h.api('projects', { path: 'test/trails' })
  const path = 'test/second'
  const { profile, base } = await h.api('projects/inspect', { path })
  const updated: Project = await h.api('projects/' + p.id + '/repositories', {
    action: 'save',
    path,
    base,
    profile,
    readOnly: false,
    version: p.version,
  })
  await h.api('autonomy', {
    action: 'create',
    settings: {
      id: crypto.randomUUID(),
      mode: 'wildcard',
      connection: 'Cloud agent',
      projects: [{ id: p.id, version: updated.version }],
      when: 'now',
      zone: 'UTC',
      at: '',
      minutes: 5,
    },
  })
  const scout: Builder = async () => {
    throw Error('Unexpected edits')
  }
  scout.ask = async (text) => {
    const input = JSON.parse(text.split('\n').at(-1)!)
    assert.deepEqual(Object.keys(input.files), ['trails/index.html', 'second/index.html'])
    return JSON.stringify([
      {
        kind: 'improvement',
        goal: 'Clarify the trail name',
        file: 'second/index.html',
        quote: 'event.preventDefault()',
        evidence: 'The heading is generic.',
        benefit: 'Users recognize their log.',
        test: 'The new heading says My hikes.',
        interactive: false,
        impact: 3,
        confidence: 3,
        risk: 1,
        effort: 1,
      },
    ])
  }
  await h.work(undefined, scout)
  const s = await h.state()
  assert.equal(s.runs[0]?.repositories?.length, 2, JSON.stringify(s.autonomy?.sessions[0]))
  assert.equal(s.runs[0].discoveryFile, 'second/index.html')
  const original = readFileSync(join(h.repo, 'index.html'), 'utf8')
  const implement: Builder = async () => ({
    'second/index.html': original.replace('<h1>Trail log</h1>', '<h1>My hikes</h1>'),
  })
  implement.ask = async () => JSON.stringify([{ test: 1, text: 'My hikes' }])
  await h.work(undefined, implement)
  const [review] = (await h.state()).runs
  assert.equal(review.status, 'review', review.error)
  assert.ok(review.feature)
  assert.equal(review.previewRepo, review.repositories![1].id)
  assert.equal(review.repositories![0].candidate, undefined)
})
test('A moved secondary branch can be rechecked without another build or touching either branch', async (t) => {
  const { store, p, paths, start, packets } = fixture(t)
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  writeFileSync(join(paths[1], 'about.txt'), 'Extra')
  git(paths[1], 'add', '.')
  git(
    paths[1],
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Concurrent edit',
  )
  const head = git(paths[1], 'rev-parse', 'HEAD')
  assert.throws(() => store.decide(run.id, 'approve', ''))
  const next = store.start(p.id, run.goal, run.criteria, run.id, undefined, { refresh: true })
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(packets.length, 1)
  assert.equal(next.repositories![1].base, head)
  assert.equal(git(paths[0], 'rev-parse', 'HEAD'), run.repositories![0].base)
  assert.equal(git(paths[1], 'rev-parse', 'HEAD'), head)
})
test('Reordering preserves project direction, permissions, repository instructions and identity', (t) => {
  const { store, p } = fixture(t)
  const save = (value: object) =>
    modify(
      store.state,
      p.id,
      membership.parse({ version: store.project(p.id).version, ...value }),
      false,
    )
  const project = save({
    action: 'details',
    name: 'Trail log',
    goals: ['Fast entry'],
    principles: ['Be legible'],
    instructions: 'Keep existing links.',
  })
  project.linked![0].instructions = 'Check API shape.'
  const [service, docs] = project.linked!
  const ordered = save({ action: 'order', ids: [docs.id, service.id, project.primaryId] })
  assert.equal(ordered.id, p.id)
  assert.equal(ordered.name, 'Trail log')
  assert.equal(ordered.instructions, 'Keep existing links.')
  assert.deepEqual(ordered.wildcard, project.wildcard)
  assert.equal(ordered.readOnly, true)
  assert.equal(ordered.linked![0].instructions, 'Check API shape.')
  assert.throws(
    () => store.start(p.id, 'Stale', '', undefined, undefined, { version: p.version }),
    /settings changed/,
  )
  save({ action: 'remove', id: ordered.linked![1].id })
  assert.throws(() => save({ action: 'remove', id: service.id }), /writable/)
  const last = save({ action: 'remove', id: docs.id })
  assert.equal(last.instructions, 'Keep existing links.\nCheck API shape.')
  assert.equal(last.name, 'Trail log')
})
test('A standalone repository must be disconnected before it joins another project', (t) => {
  const { root, store, paths, p } = fixture(t)
  const path = join(root, 'extra')
  cpSync(paths[1], path, { recursive: true })
  const standalone = store.add(path)
  const { profile, base } = inspect(path)
  const link = () =>
    modify(
      store.state,
      p.id,
      membership.parse({ action: 'save', profile, base, path, version: p.version, readOnly: true }),
      false,
      connect(path, profile, base),
    )
  assert.throws(link, /already connected/)
  disconnect(store.state, standalone.id)
  const project = link()
  assert.equal(project.linked!.at(-1)?.path, path)
  assert.equal(standalone.disconnected, true)
  assert.throws(() => store.add(path), /Already connected/)
})
test('A shared contract test reports incompatible frontend and backend changes', async (t) => {
  const { store, p, paths, start, set } = fixture(t)
  const path = paths[1]
  writeFileSync(join(path, 'api.js'), "module.exports={title:'Original web'}")
  writeFileSync(
    join(path, 'integration.js'),
    "if(!require('fs').readFileSync('web/index.html','utf8').includes(require('./api.js').title))throw Error('Mismatched title')",
  )
  git(path, 'add', '.')
  git(
    path,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Service contract',
  )
  const { base, profile } = inspect(path, 'api.js')
  assert.equal(profile.runner?.kind, 'cli')
  const project = modify(
    store.state,
    p.id,
    membership.parse({
      action: 'save',
      id: p.linked![0].id,
      base,
      profile,
      path,
      version: p.version,
      readOnly: false,
    }),
    false,
    connect(path, profile, base),
  )
  modify(
    store.state,
    p.id,
    {
      action: 'integration',
      command: ['node', 'service/integration.js'],
      version: project.version!,
    },
    false,
  )
  const frontend = { 'web/index.html': '<h1>Updated web</h1>' }
  set(frontend)
  const failed = await start()
  assert.equal(failed.status, 'review', failed.error)
  const integration = failed.verification!.observations.find((r) =>
    r.label.startsWith('Integration check'),
  )!
  assert.equal(integration.before?.exit, 0)
  assert.equal(integration.after?.exit, 1)
  assert.equal(git(paths[0], 'rev-parse', 'HEAD'), failed.repositories![0].base)
  set({ ...frontend, 'service/api.js': "module.exports={title:'Updated web'}" })
  const pass = await start()
  assert.equal(pass.status, 'review', pass.error)
  assert.ok(pass.repositories![1].checks!.includes('Project checks passed on both commits'))
  assert.equal(git(path, 'rev-parse', 'HEAD'), base)
})
test('Repositories with identical folder names retain their paths after changing publication order', (t) => {
  const { root, store, p, paths } = fixture(t)
  const path = join(root, 'other', 'web')
  cpSync(paths[0], path, { recursive: true })
  const { profile, base } = inspect(path)
  const next = modify(
    store.state,
    p.id,
    membership.parse({ action: 'save', profile, base, path, version: p.version, readOnly: false }),
    false,
    connect(path, profile, base),
  )
  const repos = repoNames(next)
  assert.deepEqual(
    repos.map((r) => r.key),
    ['web', 'service', 'docs', 'web-2'],
  )
  const ordered = modify(
    store.state,
    p.id,
    { action: 'order', ids: repos.map((r) => r.id).reverse(), version: next.version! },
    false,
  )
  assert.deepEqual(
    repoNames(ordered).map((r) => r.key),
    ['web-2', 'docs', 'service', 'web'],
  )
})

test('a pre-existing linked integration failure is reported on both revisions', async (t) => {
  const { store, p, packets, start } = fixture(t)
  modify(
    store.state,
    p.id,
    { action: 'integration', command: ['node', '-e', 'process.exit(2)'], version: p.version! },
    false,
  )
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  const row = run.verification!.observations.find((r) => r.label.startsWith('Integration check'))!
  assert.equal(row.before?.exit, 2)
  assert.equal(row.after?.exit, 2)
  assert.equal(packets.length, 1)
})

test('plain retry checks the secondary pin and a failed secondary-only refresh can be retried', async (t) => {
  const { store, paths, start, set, p } = fixture(t)
  set({})
  const failed = await start()
  assert.equal(failed.status, 'failed')
  set({
    'web/index.html': '<h1>Updated web</h1>',
    'service/index.html': '<h1>Updated service</h1>',
  })
  const parent = await start()
  assert.equal(parent.status, 'review', parent.error)
  function change(text: string) {
    writeFileSync(join(paths[1], 'index.html'), text)
    git(
      paths[1],
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-am',
      'Concurrent edit',
    )
  }
  change('<h1>Conflict</h1>')
  assert.throws(() => store.decide(failed.id, 'retry', ''), /Branch changed/)
  const refresh = store.start(p.id, parent.goal, '', parent.id, undefined, { refresh: true })
  await store.execute(refresh)
  assert.equal(refresh.status, 'failed')
  assert.match(refresh.error!, /combine changes/)
  change('<h1>Updated service</h1>')
  const next = store.start(p.id, parent.goal, '', parent.id, undefined, {
    refresh: true,
    retry: { run: refresh },
  })
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.ok(next.repositories![0].candidate)
  assert.equal(next.repositories![1].candidate, undefined)
  assert.equal(next.repositories![1].base, git(paths[1], 'rev-parse', 'HEAD'))
  store.decide(next.id, 'approve', '')
  assert.equal(git(paths[0], 'rev-parse', 'HEAD'), next.repositories![0].candidate)
})
