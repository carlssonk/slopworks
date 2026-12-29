import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { harness } from './cloud-harness.ts'
import { due as wakeDue, read } from '../cloud/database.ts'
import type { Settings } from '../server/standing.ts'
import type { Builder } from '../server/builder.ts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { blob, git } from '../server/git.ts'
import { inbox } from '../src/ideaGroups.ts'
import { post } from '../runner/client.ts'

const fix = {
  goal: 'Fix blank trail entries and explain the required input.',
  file: 'index.html',
  quote: "document.querySelector('input').value",
  evidence: 'Submit a name containing just spaces. A blank hike is added.',
  benefit: 'Accidental blank hikes no longer clutter the log.',
  test: 'Submitting only spaces explains that a name is required.',
  interactive: true,
  impact: 3,
  confidence: 3,
  risk: 1,
  effort: 1,
}
const steps = [
  { fill: 'form input', value: '   ' },
  { click: 'form button' },
  { test: 1, text: 'Enter a hike name' },
]
const routine = { agent: 'Claude Code Cloud', machine: 'routine' }
function repair(html: string) {
  return html.replace(
    'event.preventDefault()',
    `event.preventDefault()
  if(!document.querySelector('input').value.trim()){
    const warning=document.createElement('p')
    warning.textContent='Enter a hike name'
    event.target.after(warning)
    return
  }`,
  )
}
const managed: Builder = async (p, _r, base) => ({
  'index.html': repair(blob(p.path, base, 'index.html').toString()),
})
managed.ask = async (prompt) => JSON.stringify(prompt.startsWith('Discover') ? [fix] : steps)
async function setup(t: TestContext, remote = false) {
  const h = await harness(remote)
  t.after(h.close)
  const p = await h.api('projects', { path: 'test/trails' })
  if (remote) await h.api('settings', { timeout: 5, target: routine })
  const create = async (extra: Partial<Settings> = {}) => {
    const settings: Settings = {
      id: crypto.randomUUID(),
      goal: 'Improve usability when adding a hike.',
      avoid: 'Do not change existing entries.',
      projects: [{ id: p.id, version: p.version ?? p.id, files: ['index.html'] }],
      connection: remote ? 'Claude Code Cloud' : 'Cloud agent',
      inputs: [],
      minutes: 4,
      calls: 3,
      retries: 0,
      objectives: 1,
      pending: 1,
      when: 'once',
      at: '2099-01-01T10:00',
      zone: 'Europe/Stockholm',
      ...extra,
    }
    await h.api('autonomy', { action: 'create', settings })
    return settings
  }
  const due = async (offset = -1000) => {
    const { state, save } = await read(h.db)
    state.autonomy!.plans[0].next = Date.now() + offset
    await save()
  }
  return { h, p, create, due }
}
type Harness = Awaited<ReturnType<typeof harness>>
async function claim(h: Harness, i: number) {
  // The independent review is dispatched only after Chromium has recorded
  // and replayed both screen sizes. Fail early if the job is already closed.
  for (let n = 0; n < 800 && !h.fires[i]; n++) {
    if (n % 25 === 0) {
      const state = await h.state()
      if (state.runs[0]?.status === 'failed') assert.fail(state.runs[0].error)
      const active = state.runs[0]
      if ((!active || active.autonomy) && state.autonomy?.sessions[0]?.ended)
        assert.fail(state.autonomy.sessions[0].reason)
    }
    await wait(80)
  }
  assert.ok(h.fires[i], 'Expected callback ' + i)
  const { id, secret } = h.fires[i]
  const send = (step: string, data: object = {}) =>
    fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...data }),
    })
  const response = await send('claim', { workspaceVersion: 1 })
  assert.equal(response.status, 200)
  const { packet, stage } = await response.json()
  const complete = async (edits: object) => {
    const reply = await send('complete', { edits })
    assert.equal(reply.status, 200, await reply.text())
  }
  return { packet, stage, send, complete }
}
const report = (data: unknown) => ({ 'verification.json': JSON.stringify(data) })
test('hosted visual discovery preserves the manual check through verification', async (t) => {
  const { h, create, due } = await setup(t)
  const visual = {
    ...fix,
    goal: 'Improve the heading contrast.',
    test: 'Read the heading against the background.',
    interactive: false,
    manual: true,
  }
  await create()
  await due()
  await h.wake()
  const builder: Builder = async (p, _r, base) => ({
    'index.html': blob(p.path, base, 'index.html').toString() + '<style>h1{color:navy}</style>',
  })
  builder.ask = async (prompt) => {
    assert.ok(prompt.startsWith('Discover'))
    return JSON.stringify([visual])
  }
  await h.work(h.jobs[0], builder)
  await h.work(h.jobs[1], builder)
  const [run] = (await h.state()).runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.verification?.manual, visual.test)
  assert.equal(run.feature, undefined)
})

test('hosted Autopilot implements the agent’s first eligible choice even when another scores higher', async (t) => {
  const { h, p, create, due } = await setup(t)
  const initial = h.head()
  const { profile, base } = await h.api('projects/inspect', { path: p.path })
  const wildcard = {
    principles: ['Make errors actionable.'],
    goals: ['No blank names in the log.'],
  }
  await h.api('projects/' + p.id + '/settings', { profile: { ...profile, wildcard }, base })
  const [project] = (await h.state()).projects
  await create({
    mode: 'wildcard',
    goal: '',
    avoid: 'Keep old hikes intact.',
    projects: [{ id: p.id, version: project.version!, files: p.editable }],
  })
  await due()
  await h.wake()
  let prompt = ''
  const scout: Builder = async () => {
    throw Error('Unexpected edits')
  }
  scout.ask = async (text) => {
    prompt = text
    return JSON.stringify([
      { ...fix, kind: 'fix', principle: 1, projectGoal: 1, impact: 2, effort: 2 },
      {
        ...fix,
        kind: 'feature',
        principle: 1,
        projectGoal: 1,
        goal: 'Add a trail counter',
        quote: 'event.preventDefault()',
      },
    ])
  }
  await h.work(h.jobs[0], scout)
  const context = JSON.parse(prompt.split('\n').at(-1)!)
  assert.equal(context.mode, 'wildcard')
  assert.equal(context.standingGoal, undefined)
  assert.equal(context.avoid, 'Keep old hikes intact.')
  assert.match(prompt, /build, improve or fix/)
  const [finding] = (await h.state()).autonomy!.sessions[0].findings
  assert.ok(finding.ideas[1].score > finding.ideas[0].score)
  assert.equal(finding.ideas[0].goalText, wildcard.goals[0])
  assert.equal(finding.ideas[0].principleText, wildcard.principles[0])
  assert.match(finding.ideas[0].reason, /first eligible/)
  assert.match(finding.ideas[1].reason, /Deferred/)
  await h.work(h.jobs[1], managed)
  const state = await h.state()
  assert.equal(state.runs[0].goal, fix.goal)
  assert.equal(state.runs[0].status, 'review', state.runs[0].error)
  assert.equal(state.autonomy!.sessions[0].calls, 3)
  assert.equal(h.head(), initial)
})

test('hosted standing goals keep all approved paths while bounding discovery to relevant files', async (t) => {
  const { h, p, due } = await setup(t)
  for (let i = 0; i < 24; i++)
    writeFileSync(join(h.repo, 'module-' + i + '.js'), '// ' + 'x'.repeat(6100))
  git(h.repo, 'add', '.')
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'More files',
  )
  git(h.repo, 'push', h.remote, 'main')
  const { files, profile, base } = await h.api('projects/inspect', { path: p.path })
  const wildcard = {
    principles: ['Preserve existing work'],
    goals: ['Make adding a hike predictable'],
  }
  const allowed = (files as string[]).filter((path) => path !== 'module-1.js')
  await h.api('projects/' + p.id + '/settings', {
    profile: { ...profile, wildcard, editable: allowed },
    base,
  })
  const [project] = (await h.state()).projects
  assert.ok(allowed.indexOf('module-9.js') > 12)
  const settings = {
    id: crypto.randomUUID(),
    goal: 'Review module-9.js and module-1.js',
    projects: [{ id: p.id, version: project.version }],
    connection: 'Cloud agent',
    minutes: 4,
    when: 'once',
    at: '2099-01-01T10:00',
    zone: 'Europe/Stockholm',
  }
  const submit = (input: object) => h.api('autonomy', { action: 'create', settings: input })
  await assert.rejects(
    submit({ ...settings, projects: [{ id: p.id, version: p.version }] }),
    /permissions changed/,
  )
  await submit(settings)
  await due()
  await h.wake()
  let prompt = ''
  const scout: Builder = async () => {
    throw Error('Unexpected edits')
  }
  scout.ask = async (text) => {
    prompt = text
    return '[]'
  }
  await h.work(h.jobs[0], scout)
  const data = JSON.parse(prompt.split('\n').at(-1)!)
  assert.deepEqual(data.projectGuidance, wildcard)
  assert.ok(data.files['module-9.js'])
  assert.ok(!data.files['module-1.js'])
  assert.ok(JSON.stringify(data.files).length <= 90000)
  const state = await h.state()
  assert.deepEqual(state.autonomy!.plans[0].projects[0].files, allowed)
  assert.equal(state.autonomy!.sessions[0].calls, 1)
  assert.equal(h.head(), base)
})

test('Scheduled hosted session finishes offline with duplicate triggers, narrow assignment scopes and no automatic publication', async (t) => {
  const { h, p, create, due } = await setup(t, true)
  const base = h.head()
  const settings = await create()
  await h.api('autonomy', { action: 'create', settings })
  assert.equal((await h.state()).autonomy?.plans.length, 1)
  await h.wake()
  assert.equal(h.jobs.length, 0)
  await due()
  await Promise.all([h.wake(), h.wake(), h.wake()])
  assert.equal(h.jobs.length, 1)
  const snapshot = (await read(h.db)).state
  assert.equal(snapshot.autonomy?.sessions.length, 1)
  assert.equal(snapshot.machines.length, 0)
  assert.equal(snapshot.autonomy?.plans[0].next, undefined)
  assert.equal(snapshot.jobs[0].deadline, snapshot.autonomy?.sessions[0].deadline)
  await assert.rejects(h.api('runs', { project: p.id, goal: 'Race', criteria: '' }), /in progress/)
  const scout = h.work()
  const first = await claim(h, 0)
  assert.equal(first.stage, 'discover')
  assert.deepEqual(first.packet.editable, ['verification.json'])
  const context = JSON.parse(first.packet.prompt.split('\n').at(-1))
  assert.deepEqual(Object.keys(context.files), ['index.html'])
  assert.equal(context.standingGoal, settings.goal)
  assert.ok(!first.packet.prompt.includes(fix.goal))
  await first.complete(report([fix]))
  await scout
  assert.equal(h.jobs.length, 2)
  await h.wake()
  assert.equal(h.jobs.length, 2)
  const build = h.work()
  const second = await claim(h, 1)
  assert.equal(second.stage, 'build')
  assert.deepEqual(second.packet.editable, ['index.html'])
  assert.ok(second.packet.prompt.includes(fix.test))
  await second.complete({ 'index.html': repair(context.files['index.html']) })
  const demo = await claim(h, 2)
  assert.equal(demo.stage, 'plan')
  await demo.complete(report(steps))
  await build
  await h.wake()
  const state = await h.state()
  const [run] = state.runs
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.provider, 'Claude Code Cloud')
  assert.equal(run.feature!.requirements[0].label, fix.test)
  assert.equal(h.head(), base)
  assert.equal(h.jobs.length, 2)
  const [session] = state.autonomy!.sessions
  assert.ok(session.ended)
  assert.equal(session.calls, 3)
  assert.equal(session.findings[0].discoveryUsage?.calls, 1)
  assert.equal(session.objectives, 1)
  assert.equal(session.findings[0].ideas[0].run, run.id)
  // Explore has no explicit defect flag. Check the actual replay evidence
  // on both viewports, including the step and the discovered requirement.
  for (const view of ['desktop', 'mobile']) {
    assert.ok(
      run.checks?.includes(
        `Behavior change on ${view} · Demo step 3 failed on Before and passed on After · ${fix.test}`,
      ),
      run.checks?.join(', '),
    )
  }
  assert.equal((await read(h.db)).state.jobs.length, 0)
  await h.api('runs/' + run.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), run.candidate)
})
test('A quiet Worker can skip history reads until the earliest active window or pending job', async (t) => {
  const { h, create, due } = await setup(t)
  assert.equal(await wakeDue(h.db), false)
  const later = await create({ at: '2099-01-02T10:00' })
  const first = await create()
  const current = await read(h.db)
  const time = current.state.autonomy!.plans.find((p) => p.id === first.id)!.next!
  assert.equal(await wakeDue(h.db, time - 1), false)
  assert.equal(await wakeDue(h.db, time), true)
  await h.wake()
  assert.equal((await read(h.db)).version, current.version)
  await h.api('autonomy', { action: 'pause', id: first.id })
  assert.equal(await wakeDue(h.db, time), false)
  await h.api('autonomy', { action: 'stop', id: later.id })
  assert.equal(await wakeDue(h.db, Number.MAX_SAFE_INTEGER), false)
  await h.api('autonomy', { action: 'resume', id: first.id })
  await due()
  await h.wake()
  assert.equal(h.jobs.length, 1)
  assert.equal(await wakeDue(h.db), true)
  await h.api('autonomy', { action: 'stop', id: first.id })
  assert.equal(await wakeDue(h.db), false)
})
test('Pausing, missed windows and an interrupted lease never grant a second discovery', async (t) => {
  const { h, create, due } = await setup(t)
  const initial = await create()
  await h.api('autonomy', { action: 'pause', id: initial.id })
  await due(-600000)
  await h.wake()
  assert.equal((await h.state()).autonomy!.sessions.length, 0)
  await h.api('autonomy', { action: 'resume', id: initial.id })
  assert.match((await h.state()).autonomy!.sessions[0].reason, /expired/)
  assert.equal(h.jobs.length, 0)
  await create({ when: 'now' })
  const db = await read(h.db)
  db.state.jobs[0].deadline = Date.now() - 1
  await db.save()
  await h.wake()
  await h.wake()
  await assert.rejects(h.work(), /409/)
  assert.equal(h.jobs.length, 1)
  const state = await h.state()
  assert.match(state.autonomy!.sessions[0].findings[0].note, /expired/)
  assert.equal(state.runs.length, 0)
})
test('Stopping an authenticated discovery invalidates callbacks and discards late results', async (t) => {
  const { h, create } = await setup(t, true)
  const plan = await create({ when: 'now' })
  const work = h.work()
  const task = await claim(h, 0)
  const promptKey = 'handoffs/' + h.fires[0].id + '/input'
  assert.ok(await h.media.head(promptKey))
  await h.api('autonomy', { action: 'stop', id: plan.id })
  assert.equal(await h.media.head(promptKey), null)
  assert.ok(!(await task.send('complete', { edits: report([fix]) })).ok)
  await assert.rejects(work)
  await h.wake()
  assert.equal(h.jobs.length, 1)
  const state = await h.state()
  assert.match(state.autonomy!.sessions[0].reason, /Stopped/)
  assert.equal(state.runs.length, 0)
  assert.equal((await read(h.db)).state.jobs.length, 0)
})
test('Revoked file permission or paired connection cannot switch to a managed adapter on a scheduled start', async (t) => {
  const { h, create, due } = await setup(t)
  const { code } = await h.api('runners/pair', {})
  await post({ url: h.url, secret: code }, 'connect', {
    name: 'Laptop',
    agents: ['Codex'],
    slots: 1,
  })
  const target = { machine: (await h.state()).machines![0].id, agent: 'Codex' }
  await h.api('settings', { timeout: 5, target })
  await create({ connection: 'Codex' })
  await h.api('runners/' + target.machine, { action: 'revoke' })
  await h.api('settings', { timeout: 5, target: null })
  await due()
  await h.wake()
  assert.equal(h.jobs.length, 0)
  assert.match((await h.state()).autonomy!.sessions[0].reason, /fallback/)
  await create()
  await due()
  const { state, save } = await read(h.db)
  state.projects[0].version = crypto.randomUUID()
  await save()
  await h.wake()
  assert.equal(h.jobs.length, 0)
  assert.match((await h.state()).autonomy!.sessions[0].findings[0].note, /permissions/)
})
test('hosted standing goals report a skipped discovery with its file selection', async (t) => {
  const { h, create } = await setup(t)
  await create({ when: 'now' })
  const scout: Builder = async () => {
    throw Error('Unexpected edits')
  }
  scout.ask = async () => '[{"skip":"already_met"}]'
  await h.work(undefined, scout)
  const state = await h.state()
  const session = state.autonomy!.sessions[0]
  assert.match(session.reason, /already met/)
  assert.equal(session.calls, 1)
  assert.deepEqual(session.findings[0].discoverySources, {
    total: 1,
    supplied: 1,
    paths: ['index.html'],
  })
  assert.equal(state.runs.length, 0)
})
test('Managed hosted discovery leaves an underfunded suggestion for explicit promotion and rechecks evidence', async (t) => {
  const { h, p, create } = await setup(t)
  await create({ when: 'now', calls: 1 })
  await h.work(undefined, managed)
  const state = await h.state()
  assert.equal(state.runs.length, 0)
  assert.equal(state.autonomy?.sessions[0].calls, 1)
  assert.match(state.autonomy!.sessions[0].findings[0].note, /Too few/)
  const group = inbox(state, p.id)[0]
  const path = 'projects/' + p.id + '/ideas'
  const cmd = {
    id: group.first.idea.id,
    version: 0,
    action: 'promote',
    projectVersion: p.version ?? p.id,
    connection: 'Cloud agent',
  }
  await assert.rejects(h.api(path, { ...cmd, connection: 'Codex' }), /connection/)
  await h.api(path, cmd)
  await h.work(undefined, managed)
  const next = await h.state()
  assert.equal(next.runs[0].status, 'review', next.runs[0].error)
  assert.equal(next.runs[0].usage?.calls, 2)
  assert.equal(inbox(next, p.id)[0].first.idea.run, next.runs[0].id)
  assert.equal(h.head(), next.runs[0].base)
})

test('compatible Claude discovery can inspect a whole checkout but returns ideas only', async (t) => {
  const { h, create } = await setup(t, true)
  await h.api('claude', { action: 'test' })
  const { id, secret } = h.fires.shift()!
  for (const step of ['claim', 'complete']) {
    const response = await fetch(h.url + '/jobs/personal/' + step, {
      method: 'POST',
      headers: { 'X-Slopworks-Task': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        step === 'claim'
          ? { id, workspaceVersion: 1, inspect: true }
          : { id, edits: { 'connection.txt': 'connected' } },
      ),
    })
    assert.equal(response.status, 200)
  }
  assert.equal((await h.state()).claude?.test?.inspect, true)
  await create({ when: 'now' })
  const before = h.head()
  const run = h.work().catch((e: Error) => e)
  const { packet, stage, send, complete } = await claim(h, 0)
  assert.equal(stage, 'discover')
  assert(packet.workspace && packet.inspect)
  const archive = await send('workspace')
  assert.equal(archive.status, 200)
  assert.equal(Buffer.from(await archive.arrayBuffer()).readUInt16BE(), 0x1f8b)
  assert.equal((await send('complete', { edits: { 'index.html': 'unauthorized' } })).status, 400)
  await complete(report([{ skip: 'already_met' }]))
  assert.equal(await run, undefined)
  assert.equal(h.head(), before)
  assert.equal((await h.state()).runs.length, 0)
  assert.equal(await h.media.head('handoffs/' + h.jobs[0].job + '/workspace-discover.tar.gz'), null)
})
