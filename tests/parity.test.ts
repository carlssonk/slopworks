import { everything } from './layers.ts'
import { once } from 'node:events'
import { post, listen, type Info } from '../runner/client.ts'
import { inbox } from '../src/ideaGroups.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { readFileSync, realpathSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { harness, proofResponse } from './cloud-harness.ts'
import { blob, inspect, git } from '../server/git.ts'
import { discoverContext } from '../server/project-map.ts'
import { inspectProject } from '../server/inspect.ts'
import { Store } from '../server/store.ts'
import { examples } from '../server/examples.ts'
import { read } from '../cloud/database.ts'
import type { Builder } from '../server/builder.ts'
import type { Project } from '../src/model.ts'

type Harness = Awaited<ReturnType<typeof harness>>
const path = 'test/trails'
const signal = new AbortController().signal
const json = (value: unknown) => JSON.parse(JSON.stringify(value))
async function inspection(h: Harness, route: string, input: object, builder?: Builder) {
  const { ticket } = await h.api(route, input)
  assert.ok(ticket)
  await h.work(undefined, builder)
  return h.api('inspections/' + ticket, {})
}

test('Both adapters rehearse unsaved settings and rank the same project files and runtime controls', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { profile, base } = inspect(realpathSync(h.repo))
  profile.shareRuntime = true
  profile.agentChecks = true
  const local = new Store(join(dirname(h.repo), 'store'))
  const check = await local.rehearse(h.repo, profile, base, signal)
  assert.deepEqual(await inspection(h, 'projects/test', { path, profile, base }), check)
  const find = {
    path,
    base,
    entry: profile.entry,
    goal: 'Highlight logged hikes in the form',
    staticSite: false,
    readOnly: [],
  }
  assert.deepEqual(
    await inspection(h, 'projects/discover', find),
    json(discoverContext({ ...find, path: h.repo })),
  )
  assert.deepEqual((await h.state()).projects, [])
  const connected: Project = await h.api('projects', { path, profile, base })
  const p = local.add(h.repo, profile, base)
  const input = { version: connected.version!, goal: find.goal, observe: true }
  const map = await inspectProject(
    p,
    base,
    { kind: 'context', input: { ...input, version: p.version! } },
    signal,
  )
  assert.deepEqual(await inspection(h, 'projects/' + connected.id + '/context', input), json(map))
  assert.ok(map.runtime)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal((await read(h.db)).state.planning?.length, 0)
  const state = await h.state()
  assert.equal(state.capabilities?.planning, 'unavailable')
  const preview = await inspection(h, 'projects/' + connected.id + '/preview', {
    agent: state.agent,
    version: connected.version,
  })
  assert.equal(preview.base, base)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal(h.head(), base)
})

test('Hosted preview pins private pixels through managed chat and Direct, then retires the capability', async (t) => {
  const h = await harness(false, false, true)
  t.after(h.close)
  const p = await h.api('projects', { path })
  const route = 'projects/' + p.id
  const state = await h.state()
  assert.equal(state.refinementAvailable, true)
  const identity = { version: p.version, agent: state.agent }
  const preview = await inspection(h, route + '/preview', identity)
  const get = () => h.request(route + '/preview/' + preview.id)
  const pixels = Buffer.from(await (await get()).arrayBuffer()).toString('base64')
  assert.match(pixels, /^iVBOR/)
  assert.equal(preview.base, h.head())
  assert(!JSON.stringify(await h.state()).includes(preview.id))
  const { goal, criteria, file, addition } = examples.browser
  const calls: string[] = []
  const builder: Builder = async (project, run, start, _, image) => {
    assert.equal(run.effort, 'high')
    assert.equal(readFileSync(image!).toString('base64'), pixels)
    calls.push('build')
    return { [file]: blob(project.path, start, file).toString() + addition }
  }
  builder.native = true
  builder.ask = async (prompt, _signal, effort, _schema, image, _retry, checkout) => {
    if (prompt.includes('Discuss the project')) {
      assert.ok(checkout)
      assert.equal(image, pixels)
      calls.push('chat')
      return JSON.stringify({ reply: 'It uses a form.', goal: '' })
    }
    if (prompt.includes('Independently attempt')) {
      assert.equal(effort, 'high')
      assert.ok(image && image !== pixels)
      calls.push('challenge')
      return JSON.stringify({
        verdict: 'clear',
        finding: 'Looks OK',
        check: 'Test again',
        code: '00000',
      })
    }
    return proofResponse(prompt)['verification.json']
  }
  const input = {
    ...identity,
    goal: '',
    evidence: '',
    message: 'How does logging work?',
    interview: false,
    answers: [],
    criteria: '',
    screenshot: preview.id,
  }
  const answer = await inspection(h, route + '/refine', input, builder)
  assert.equal(answer.reply, 'It uses a form.')
  assert.equal((await h.state()).runs.length, 0)
  const direct = {
    project: p.id,
    goal: goal + ' without changing authentication',
    criteria,
    layers: everything,
    effort: 'auto',
    screenshot: preview.id,
    evidence: 'private example',
  }
  await h.api('runs', direct)
  await assert.rejects(h.api('runs', direct), /preview/i)
  assert.equal((await get()).ok, false)
  await h.work(undefined, builder)
  assert.deepEqual(calls, ['chat', 'build', 'challenge'])
  const [run] = (await h.state()).runs
  assert.equal(run.status, 'review', run.error)
  assert.ok(run.screenshots && run.autoEffort?.risk)
  assert.equal(run.challenge?.verdict, 'unavailable')
  assert.equal(run.evidence, direct.evidence)
  assert(!JSON.stringify(run).includes(preview.id))
  assert.equal((await h.media.list({ prefix: 'handoffs/original/' })).objects.length, 0)
  assert.equal((await h.media.list({ prefix: 'handoffs/previews/' })).objects.length, 0)
  assert.equal(h.head(), preview.base)
})

test('A hosted second opinion is pinned and blind, and cannot submit an edit or reuse the chat', async (t) => {
  const h = await harness()
  t.after(h.close)
  const review = await h.seed()
  const route = 'runs/' + review.id + '/opinion'
  const input = { agent: 'Claude Code', candidate: review.candidate, screenshots: false }
  await assert.rejects(h.api(route, input), /Connect Claude Code/)
  const { state, save } = await read(h.db)
  state.runs[0].evidence = 'private report'
  state.runs[0].challenge = { verdict: 'clear', finding: 'private verdict', check: 'earlier check' }
  await save()
  const info: Info = {
    name: 'Reviewer',
    agents: ['Claude Code'],
    slots: 1,
    native: true,
    inspect: true,
  }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const c = new AbortController()
  const finding = 'Form submission needs a keyboard check.'
  const loop = listen(
    { url: h.url, secret },
    info,
    c.signal,
    async (agent, packet) => {
      assert.equal(agent, input.agent)
      assert.equal(packet.workspace, undefined)
      assert.deepEqual(packet.editable, ['verification.json'])
      assert.equal(packet.image, undefined)
      assert.equal(packet.effort, 'high')
      assert.doesNotMatch(packet.prompt, /private report|private verdict|earlier check/)
      assert.match(packet.prompt, /Independently attempt/)
      return {
        'verification.json': JSON.stringify([
          { verdict: 'concern', finding, check: 'Press Enter' },
        ]),
      }
    },
    60,
  )
  t.after(async () => {
    c.abort()
    await loop
  })
  await assert.rejects(h.api(route, { ...input, agent: 'Codex' }), /different reviewer/)
  await assert.rejects(h.api(route, { ...input, candidate: review.base }), /changed/)
  const { ticket } = await h.api(route, input)
  assert.deepEqual((await h.state()).pendingOpinions, [review.id])
  await assert.rejects(h.api(route, input), /in progress/)
  await h.work()
  const result = await h.api('inspections/' + ticket, {})
  assert.equal(result.finding, finding)
  const after = await h.state()
  assert.deepEqual(after.pendingOpinions, [])
  assert.deepEqual(after.runs[0].secondOpinion, result)
  assert.equal(after.runs[0].challenge?.finding, 'private verdict')
  await assert.rejects(h.api(route, input), /changed/)
  assert.equal(after.runs.length, 1)
  assert.equal(h.head(), review.base)
})

test('Full repository Explore can promote verified source evidence with no explicit file list', async (t) => {
  const h = await harness(false, false, true)
  t.after(h.close)
  const { profile, base } = await h.api('projects/inspect', { path })
  const p = await h.api('projects', {
    path,
    base,
    profile: { ...profile, repository: true, editable: [] },
  })
  const idea = {
    goal: 'Make the title clearer',
    file: 'index.html',
    quote: '<title>Trail log</title>',
    evidence: 'The title is generic.',
    benefit: 'Identify hikes',
    test: 'Check the title',
    interactive: false,
    manual: true,
    impact: 3,
    confidence: 3,
    risk: 1,
    effort: 1,
  }
  const builder: Builder = async (p, _r, base) => ({
    'index.html': blob(p.path, base, 'index.html').toString() + '<style>h1{color:navy}</style>',
  })
  builder.native = true
  builder.ask = async (prompt) => {
    assert.match(prompt, /Discover/)
    assert.match(prompt, /Trail log/)
    return JSON.stringify([idea])
  }
  await h.api('autonomy', {
    action: 'create',
    settings: {
      id: crypto.randomUUID(),
      goal: 'Improve trail reports',
      connection: 'Cloud agent',
      projects: [{ id: p.id, version: p.version, files: [] }],
      minutes: 4,
      inputs: [],
      calls: 1,
      retries: 0,
      objectives: 1,
      pending: 1,
      avoid: '',
      when: 'now',
      at: '',
      zone: 'Europe/Stockholm',
    },
  })
  await h.work(undefined, builder)
  const before = await h.state()
  const session = before.autonomy!.sessions[0]
  assert.equal(session.findings[0].discoverySources?.total, 1, session.reason)
  const [group] = inbox(before, p.id)
  await h.api('projects/' + p.id + '/ideas', {
    action: 'promote',
    id: group.first.idea.id,
    version: group.version,
    connection: 'Cloud agent',
    projectVersion: p.version,
  })
  await h.work(undefined, builder)
  const [result] = (await h.state()).runs
  assert.equal(result.status, 'review', result.error)
  assert.equal(result.idea?.file, idea.file)
  assert.equal(result.verification?.manual, idea.test)
  assert.equal(h.head(), base)
})

test('Local setup, preview and verification use the hosted app runtime and release its port', async (t) => {
  const { createServer } = await import('node:net')
  const h = await harness()
  t.after(h.close)
  const { profile, base } = inspect(realpathSync(h.repo))
  if (profile.runner?.kind !== 'browser') throw Error('Missing browser fixture')
  const occupied = createServer()
  occupied.listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  const port = (occupied.address() as { port: number }).port
  const { goal, criteria, file, addition } = examples.browser
  profile.runner.web = {
    port,
    path: '/',
    start: [
      'node',
      '-e',
      `require('node:http').createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(require('fs').readFileSync('index.html'))}).listen(Number(process.env.PORT),process.env.HOST)`,
    ],
  }
  const store = new Store(join(dirname(h.repo), 'local'), async (p, _run, sha) => ({
    [file]: blob(p.path, sha, file).toString() + addition,
  }))
  try {
    await assert.rejects(store.rehearse(h.repo, profile, base, signal), /Port .*unavailable/)
  } finally {
    occupied.close()
    await once(occupied, 'close')
  }
  const p = store.add(h.repo, profile, base)
  assert.ok((await store.rehearse(h.repo, profile, base, signal)).checks.includes('mobile'))
  const preview = await store.previewApp(p.id, p.version!, store.agent, signal)
  assert.equal(preview.base, base)
  const run = store.start(p.id, goal, criteria)
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks!.join(' '), /App server ready/)
  occupied.listen(port, '127.0.0.1')
  await once(occupied, 'listening')
  occupied.close()
  assert.equal(h.head(), base)
})

test('A paired file builder can investigate once, propose an offline comparison and challenge the result', async (t) => {
  const h = await harness()
  const info: Info = { name: 'File builder', agents: ['Codex'], slots: 1 }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
  const { profile, base } = await h.api('projects/inspect', { path })
  const p = await h.api('projects', { path, base, profile: { ...profile, agentChecks: true } })
  const c = new AbortController()
  const calls: string[] = []
  const proposal = { claim: 'Node is available', command: ['node', '--version'], compare: true }
  const loop = listen(
    { url: h.url, secret },
    info,
    c.signal,
    async (_agent, packet): Promise<Record<string, string>> => {
      assert.equal(packet.effort, 'high')
      if (packet.prompt.startsWith('Investigate the specific question')) {
        calls.push('investigate')
        assert.deepEqual(packet.editable, ['verification.json'])
        assert.match(packet.prompt, /Which item is new/)
        return { 'verification.json': 'The new item is first.' }
      }
      if (packet.editable[0] === 'verification.json') {
        calls.push(
          packet.prompt.includes('Before implementation')
            ? 'criteria'
            : packet.prompt.includes('Independently attempt')
              ? 'challenge'
              : 'plan',
        )
        return proofResponse(packet.prompt)
      }
      if (packet.editable.includes('@investigate')) {
        calls.push('ask')
        return { '@investigate': 'Which item is new?' }
      }
      calls.push('implement')
      assert.deepEqual(packet.editable, ['index.html', '@verification'])
      assert.match(packet.prompt, /The new item is first/)
      const files = JSON.parse(packet.prompt.split('\n').at(-1)!)
      return {
        'index.html': files['index.html'] + examples.browser.addition,
        '@verification': JSON.stringify(proposal),
      }
    },
    60,
  )
  t.after(async () => {
    c.abort()
    await loop
    await h.close()
  })
  await h.api('runs', {
    project: p.id,
    goal: examples.browser.goal + ' without changing authentication',
    criteria: '',
    layers: everything,
    effort: 'auto',
    evidence: 'Owner example',
  })
  await h.work()
  const [run] = (await h.state()).runs
  assert.deepEqual(calls, ['criteria', 'ask', 'investigate', 'implement', 'plan', 'challenge'])
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.investigated, true)
  assert.equal(run.challenge?.verdict, 'concern')
  assert.deepEqual(run.proposal, proposal)
  const check = run.verification?.observations.find((o) => o.label.startsWith('Proposed check'))
  assert.equal(check?.before?.status, 'passed')
  assert.equal(check?.after?.status, 'passed')
  assert.doesNotMatch(run.diff!, /@investigate|@verification/)
  assert.equal(h.head(), base)
})

test('Verification retry retains the saved builder report, offline proposal, effort and owner evidence', async (t) => {
  const h = await harness(false, false, true)
  t.after(h.close)
  const { profile, base } = await h.api('projects/inspect', { path })
  const p = await h.api('projects', { path, base, profile: { ...profile, agentChecks: true } })
  const proposal = { claim: 'Node is available', command: ['node', '--version'], compare: true }
  const builderReport = { commands: ['node --version'], observation: 'Inspected form.' }
  let builds = 0
  let fail = true
  const builder: Builder = async (p, run, sha) => {
    ++builds
    run.proposal = proposal
    run.builderReport = builderReport
    run.native = true
    return { 'index.html': blob(p.path, sha, 'index.html').toString() + examples.browser.addition }
  }
  builder.native = true
  builder.ask = async (prompt, _signal, effort) => {
    if (prompt.includes('Independently attempt')) throw Error('Advisory outage')
    if (!prompt.includes('Before implementation') && fail) return 'not a plan'
    assert.equal(effort, 'high')
    return proofResponse(prompt)['verification.json']
  }
  const evidence = 'Only the new row should be styled.'
  const { id } = await h.api('runs', {
    project: p.id,
    goal: examples.browser.goal + ' without changing authentication',
    criteria: '',
    evidence,
    effort: 'auto',
  })
  // Without layers this is a task from before they existed. A failed demo plan ends it.
  await h.db
    .prepare("UPDATE records SET value=json_remove(value,'$.layers') WHERE key=?")
    .bind('run:' + id)
    .run()
  await assert.rejects(h.work(undefined, builder))
  const [failed] = (await h.state()).runs
  assert.equal(failed.layers, undefined)
  assert.ok(failed.saved?.sha, failed.error)
  assert.deepEqual(failed.proposal, proposal)
  assert.deepEqual(failed.builderReport, builderReport)
  assert.ok(failed.autoEffort?.replanned)
  fail = false
  await h.api('runs/' + failed.id, { action: 'retry' })
  await h.work(undefined, builder)
  const [run] = (await h.state()).runs
  assert.equal(builds, 1)
  assert.equal(run.candidate, failed.saved?.sha)
  assert.equal(run.evidence, evidence)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.effort, 'high')
  assert.equal(run.autoEffort?.replanned, true)
  assert.equal(run.challenge?.verdict, 'unavailable')
  assert.equal(
    run.verification?.observations.find((o) => o.label.startsWith('Proposed check'))?.after?.status,
    'passed',
  )
  assert.equal(h.head(), base)
  await h.api('runs/' + run.id, { action: 'redirect', reason: 'Make it orange.' })
  const [redirect] = (await h.state()).runs
  assert.equal(redirect.evidence, evidence)
  // Feedback on an older task starts a clean run, without its automatic effort.
  assert.deepEqual(redirect.layers, [])
  assert.equal(redirect.effort, undefined)
  assert.equal(redirect.saved, undefined)
})

test('Hosted file-only chat can use approved sources without receiving a checkout', async (t) => {
  const h = await harness()
  const info: Info = { name: 'File planner', agents: ['Codex'], slots: 1 }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { timeout: 5, target: { machine, agent: 'Codex' } })
  const p = await h.api('projects', { path })
  const c = new AbortController()
  let calls = 0
  const loop = listen(
    { url: h.url, secret },
    info,
    c.signal,
    async (_agent, packet) => {
      calls++
      assert.deepEqual(packet.editable, ['verification.json'])
      assert.equal(packet.workspace, undefined)
      assert.match(packet.prompt, /Trail log/)
      assert.match(packet.prompt, /Where is the form/)
      return { 'verification.json': JSON.stringify([{ reply: 'In index.html.', goal: '' }]) }
    },
    60,
  )
  t.after(async () => {
    c.abort()
    await loop
    await h.close()
  })
  assert.equal((await h.state()).capabilities?.planning, 'files')
  const result = await inspection(h, 'projects/' + p.id + '/refine', {
    version: p.version,
    agent: 'Codex',
    goal: '',
    message: 'Where is the form?',
    evidence: '',
    criteria: '',
    answers: [],
    interview: false,
  })
  assert.equal(result.reply, 'In index.html.')
  assert.equal(calls, 1)
  assert.equal((await h.state()).runs.length, 0)
})

test('Deciding a hosted review cancels a stale second opinion and releases its slot', async (t) => {
  const h = await harness()
  t.after(h.close)
  const review = await h.seed()
  const { code } = await h.api('runners/pair', {})
  await post({ url: h.url, secret: code }, 'connect', {
    name: 'Reviewer',
    agents: ['Claude Code'],
    slots: 1,
  })
  const route = 'runs/' + review.id
  const { ticket } = await h.api(route + '/opinion', {
    candidate: review.candidate,
    agent: 'Claude Code',
    screenshots: false,
  })
  assert.equal((await h.state()).occupiedSlots, 1)
  await h.api(route, { action: 'reject', reason: 'No longer needed' })
  const result = await h.state()
  assert.equal(result.occupiedSlots, 0)
  assert.deepEqual(result.pendingOpinions, [])
  assert.equal(result.runs[0].status, 'rejected')
  await assert.rejects(h.api('inspections/' + ticket, {}), /changed/)
  assert.equal((await read(h.db)).state.planning?.length, 0)
})

test('Current Codex CLI login can schedule without changing to a subscription or inheriting its plans', async (t) => {
  const h = await harness()
  t.after(h.close)
  const store = new Store(join(dirname(h.repo), 'local'))
  assert.equal(store.autonomy.connection, 'Codex CLI')
  store.state.localAgent = 'Codex'
  assert.equal(store.autonomy.connection, 'Codex')
  store.state.localAgent = 'Claude Code'
  assert.equal(store.autonomy.connection, 'Claude Code')
})

test('Locked Vite projects suggest and run identical builds on local and Actions hosts without installed dependencies', async (t) => {
  const h = await harness()
  t.after(h.close)
  // A file dependency exercises a real npm ci without reaching the registry.
  const pkg = { name: 'trail', version: '1.0.0', devDependencies: { vite: 'file:tools/vite' } }
  const vite = { name: 'vite', version: '1.0.0' }
  mkdirSync(join(h.repo, 'tools/vite/bin'), { recursive: true })
  const put = (name: string, data: object | string) =>
    writeFileSync(join(h.repo, name), typeof data === 'string' ? data : JSON.stringify(data))
  put('package.json', pkg)
  put('package-lock.json', {
    name: 'trail',
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': pkg,
      'node_modules/vite': { resolved: 'tools/vite', link: true },
      'tools/vite': vite,
    },
  })
  put('tools/vite/package.json', vite)
  put(
    'tools/vite/bin/vite.js',
    `const fs=require('node:fs'); if(process.argv[2]!=='build')process.exit(2);fs.mkdirSync('dist');fs.copyFileSync('index.html','dist/index.html')`,
  )
  git(h.repo, 'add', '.')
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Locked Vite',
  )
  git(h.repo, 'push', h.remote, 'main')
  const { base, profile } = inspect(realpathSync(h.repo))
  const remote = await h.api('projects/inspect', { path })
  assert.deepEqual(remote.profile, json(profile))
  assert.equal(remote.profile.runner.web.build[0], 'node')
  const store = new Store(join(dirname(h.repo), 'local'))
  const check = await store.rehearse(h.repo, profile, base, signal)
  assert.deepEqual(await inspection(h, 'projects/test', { path, profile, base }), check)
  const p = await h.api('projects', { path, profile, base })
  await h.api('runs', { project: p.id, goal: examples.browser.goal })
  await h.work()
  const run = (await h.state()).runs[0]
  assert.equal(run.status, 'review', run.error)
  assert.match(run.checks?.join(' ') ?? '', /npm install passed.*Build passed.*App server ready/)
  assert.equal(existsSync(join(h.repo, 'node_modules')), false)
  assert.equal(existsSync(join(h.repo, 'dist')), false)
  assert.equal(h.head(), base)
})
