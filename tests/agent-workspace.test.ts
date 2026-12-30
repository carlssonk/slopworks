import { planned } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { rememberCapture, publishCapture } from '../server/captures.ts'
import { randomBytes } from 'node:crypto'
import { workspacePartBytes } from '../server/repository.ts'
import { tmpdir } from 'node:os'
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { codexBuilder, subscriptionBuilder } from '../server/builder.ts'
import { git, connect, approve } from '../server/git.ts'
import { nativeTask } from '../server/native.ts'
import { harness } from './cloud-harness.ts'
import { listen, post } from '../runner/client.ts'
import { Store } from '../server/store.ts'
import { captureAgentScene } from '../server/agent-scene.ts'
import { readScenes } from '../server/scenes.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'local-agent-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const repo = join(dir, 'repo')
  mkdirSync(repo)
  writeFileSync(
    join(repo, 'index.html'),
    '<button>Open scene</button><script type="module" src="./color.js"></script>',
  )
  writeFileSync(join(repo, 'color.js'), 'export default "red"')
  writeFileSync(join(repo, 'private.txt'), 'unselected')
  writeFileSync(join(repo, 'README.md'), 'See color.js')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  return { dir, repo, base: git(repo, 'rev-parse', 'HEAD') }
}
const scene =
  "import color from './color.js'; export default function render(){document.body.style.background=color}"
function fakeCli(t: TestContext, dir: string, agent: 'Codex' | 'Claude Code') {
  const original = process.env.PATH
  process.env.PATH = dir + ':' + original
  t.after(() => {
    process.env.PATH = original
  })
  const claude = agent === 'Claude Code'
  writeFileSync(
    join(dir, claude ? 'claude' : 'codex'),
    `#!/usr/bin/env node
const fs=require('node:fs'),assert=require('node:assert/strict'),args=process.argv.slice(2)
const git=(...args)=>require('node:child_process').execFileSync('git',args).toString().trim()
const claude=${claude}
if(args.includes('status')){
 console.log(claude?JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}):'Logged in using ChatGPT')
 process.exit()
}
const input=fs.readFileSync(0,'utf8')
const send=output=>claude ? console.log(JSON.stringify({type:'result',structured_output:output})):fs.writeFileSync(args[args.indexOf('-o')+1],JSON.stringify(output))
if(input.includes('This is a planning request')){
 assert(input.includes('disposable Git checkout'))
 assert(input.includes('Which file handles hikes?'))
 assert(fs.existsSync('index.html'))
 assert(args.includes(claude?'--dangerously-skip-permissions':'--dangerously-bypass-approvals-and-sandbox'))
 fs.writeFileSync('discard.txt','discard')
 send({edits:[{path:'verification.json',content:JSON.stringify([{reply:'index.html',goal:''}])}]})
}else if(input.includes('Discover improvements for the standing goal')){
 assert(input.includes('disposable Git checkout'))
 assert(fs.existsSync('index.html'))
 assert(args.includes(claude?'--dangerously-skip-permissions':'--dangerously-bypass-approvals-and-sandbox'))
 fs.writeFileSync('discard.txt','discard')
 send({edits:[{path:'verification.json',content:JSON.stringify([{skip:'already_met'}])}]})
}else if(input.includes('The owner explicitly requested a demonstration')){
 send({edits:[{path:'verification.json',content:JSON.stringify([{label:'Reveal the blue scene',interactive:true}])}]})
}else if(input.includes('Design a short 5–20 second product demonstration')){
 send({edits:[{path:'verification.json',content:JSON.stringify([{click:'#scene'},{test:1,selector:'body',style:'background-color',value:'rgb(0, 0, 255)'}])}]})
}else if(input.includes('Before implementation')){
 send({edits:[{path:'verification.json',content:JSON.stringify([{label:'Inspect the scene',interactive:false,manual:true}])}]})
}else{
 assert(input.includes('Leave the finished changes in this checkout'))
 assert(!args.includes('--json-schema')&&!args.includes('--output-schema'))
 assert(args.includes(claude?'--dangerously-skip-permissions':'--dangerously-bypass-approvals-and-sandbox'))
 assert(!args.some(a=>['--tools','--disable','--no-subagents','--ignore-user-config','--sandbox','--strict-mcp-config'].includes(a)))
 if(input.includes('Inspect the large fixture')){
   assert.equal(fs.statSync('.capture-test.bin').size,${workspacePartBytes + 1})
 }
 if(input.includes('.git/slopworks-before.png')&&!fs.existsSync('color.js')){
   for(const side of ['before','after'])fs.copyFileSync(__dirname+'/'+side+'.png','.git/slopworks-'+side+'.png')
 }
 if(fs.existsSync('trails')){
   assert(fs.existsSync('second/index.html'))
   fs.appendFileSync('second/index.html','<style>body{background:orange}</style>')
   process.chdir('trails')
 }
 assert.equal(git('remote'),'')
 if(fs.existsSync('color.js')){
   assert.equal(fs.readFileSync('private.txt','utf8'),'unselected')
   assert(input.includes('.git/slopworks-scene.js'))
   fs.writeFileSync('.git/slopworks-scene.js',${JSON.stringify(scene)})
   if(input.includes('.git/slopworks-check.json'))fs.writeFileSync('.git/slopworks-check.json', JSON.stringify({claim:"Node is available",command:['node','--version'],compare:true}))
   fs.writeFileSync('color.js','export default "blue"')
   git('-c','user.name=Test','-c','user.email=test@example.com','commit','-am','Blue')
   fs.renameSync('private.txt','renamed.txt')
   git('add','renamed.txt')
 }else{
   fs.appendFileSync('index.html','<style>body{background:orange}</style>')
 }
 fs.mkdirSync('styles')
 fs.writeFileSync('styles/new.css','button{color:blue}')
 if(claude)console.log(JSON.stringify({type:'result',result:'Inspected checkout.'}))
 else fs.writeFileSync(args[args.indexOf('-o')+1],'Inspected checkout.')
}
`,
    { mode: 0o700 },
  )
}
for (const agent of ['Codex', 'Claude Code'] as const)
  test(
    agent + ' submits committed, staged and untracked changes from a full checkout',
    async (t) => {
      const { dir, repo, base } = fixture(t)
      fakeCli(t, dir, agent)
      const store = new Store(join(dir, 'data'), subscriptionBuilder(agent))
      const project = store.add(repo)
      const run = store.start(project.id, 'Make the scene blue', '', undefined, undefined, {
        layers: planned,
      })
      await store.execute(run)
      assert.equal(run.status, 'review', run.error)
      assert.equal(run.native, true)
      assert.equal(run.sceneModule, scene)
      assert.equal(run.builderReport?.observation, 'Inspected checkout.')
      assert.equal(readScenes(store.dir, run).length, 1, run.checks?.join('\n'))
      assert.deepEqual(
        git(repo, 'diff', '--no-renames', '--name-only', base, run.candidate!).split('\n'),
        ['color.js', 'private.txt', 'renamed.txt', 'styles/new.css'],
      )
      assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
      assert.equal(git(repo, 'status', '--porcelain'), '')
      approve(project, run)
      assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
      assert.equal(readFileSync(join(repo, 'renamed.txt'), 'utf8'), 'unselected')
    },
  )

test('local builds can use existing dependencies, hidden paths and large sources without sharing writes', async (t) => {
  const { repo } = fixture(t)
  writeFileSync(join(repo, 'large.js'), '//' + 'x'.repeat(100000))
  git(repo, 'add', 'large.js')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Large source',
  )
  mkdirSync(join(repo, 'node_modules'))
  const dependency = join(repo, 'node_modules/example.js')
  writeFileSync(dependency, 'original')
  const rows = [{ path: repo, start: git(repo, 'rev-parse', 'HEAD') }]
  const { edits } = await nativeTask(rows, new AbortController().signal, async (root) => {
    const installed = join(root, 'node_modules/example.js')
    assert.equal(readFileSync(installed, 'utf8'), 'original')
    writeFileSync(installed, 'changed')
    assert.equal(readFileSync(join(root, 'large.js')).length, 100002)
    writeFileSync(join(root, 'large.js'), '// updated')
    writeFileSync(join(root, '.editorconfig'), 'root = true')
    git(root, 'add', '-A')
  })
  assert.deepEqual({ ...edits }, { 'large.js': '// updated', '.editorconfig': 'root = true' })
  assert.equal(readFileSync(dependency, 'utf8'), 'original')
})

test('linked workspaces use the pinned contents, enforce read-only edits and clean up on abort', async (t) => {
  const { repo, base } = fixture(t)
  writeFileSync(join(repo, 'private.txt'), 'dirty')
  const rows = [
    { path: repo, start: base, key: 'app' },
    { path: repo, start: base, key: 'lib', readOnly: true },
  ]
  const controller = new AbortController()
  let cwd = ''
  await assert.rejects(
    nativeTask(rows, controller.signal, async (root) => {
      cwd = root
      assert.equal(readFileSync(join(root, 'app/private.txt'), 'utf8'), 'unselected')
      writeFileSync(join(root, 'lib/index.html'), 'changed')
    }),
    /read-only/,
  )
  assert(!existsSync(cwd))
  await assert.rejects(
    nativeTask(rows, controller.signal, async (root) => {
      cwd = root
      controller.abort()
    }),
    /abort/i,
  )
  assert(!existsSync(cwd))
})

async function connectRunner(
  h: Awaited<ReturnType<typeof harness>>,
  paired: boolean,
  agent: 'Codex' | 'Claude Code' = 'Claude Code',
) {
  const controller = new AbortController()
  let loop: Promise<void> | undefined
  if (paired) {
    const info = {
      agents: [agent],
      slots: 1,
      name: 'Native',
      native: true,
      inspect: true,
    }
    const { code } = await h.api('runners/pair', {})
    const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
    const machine = (await h.state()).machines![0]
    await h.api('settings', {
      timeout: 5,
      target: { machine: machine.id, agent },
    })
    loop = listen({ url: h.url, secret }, info, controller.signal, undefined, 80)
  }
  return { controller, loop }
}

for (const agent of ['Codex', 'Claude Code'] as const)
  test(agent + ' paired planning inspects a checkout and discards writes', async (t) => {
    const { dir } = fixture(t)
    fakeCli(t, dir, agent)
    const h = await harness()
    t.after(h.close)
    const { controller, loop } = await connectRunner(h, true, agent)
    try {
      const p = await h.api('projects', { path: 'test/trails' })
      const path = 'projects/' + p.id + '/refine'
      const base = h.head()
      const { ticket } = await h.api(path, {
        agent,
        version: p.version ?? p.id,
        message: 'Which file handles hikes?',
        goal: '',
        evidence: '',
        criteria: '',
        answers: [],
        interview: false,
      })
      await h.work()
      assert.deepEqual(await h.api(path + '/' + ticket, {}), {
        goal: '',
        reply: 'index.html',
        base,
      })
      assert.equal(h.head(), base)
      assert.equal((await h.state()).runs.length, 0)
    } finally {
      controller.abort()
      await loop
    }
  })

function discoverySettings(p: { id: string; version?: string }, connection: string) {
  return {
    id: crypto.randomUUID(),
    goal: 'Improve usability when adding a hike.',
    avoid: 'Do not change existing entries.',
    projects: [{ id: p.id, version: p.version ?? p.id, files: ['index.html'] }],
    connection,
    inputs: [],
    minutes: 4,
    calls: 1,
    retries: 0,
    objectives: 1,
    pending: 1,
    when: 'now',
    zone: 'Europe/Stockholm',
    at: '',
  }
}
test('Local discovery uses a native checkout and discards writes', async (t) => {
  const { dir, repo, base } = fixture(t)
  fakeCli(t, dir, 'Codex')
  const store = new Store(join(dir, 'data'))
  store.state.localAgent = 'Codex'
  const project = store.add(repo)
  store.autonomy.control({ action: 'create', settings: discoverySettings(project, 'Codex') })
  await store.autonomy.tick()
  assert.match(store.autonomy.data.sessions[0].reason, /already met/)
  assert.equal(store.state.runs.length, 0)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  assert.equal(git(repo, 'status', '--porcelain'), '')
})
for (const paired of [false, true])
  test(
    (paired ? 'Paired' : 'Managed') + ' discovery uses a native checkout and discards writes',
    async (t) => {
      const { dir } = fixture(t)
      fakeCli(t, dir, paired ? 'Claude Code' : 'Codex')
      const h = await harness()
      t.after(h.close)
      const { controller, loop } = await connectRunner(h, paired)
      try {
        const project = await h.api('projects', { path: 'test/trails' })
        const base = h.head()
        await h.api('autonomy', {
          action: 'create',
          settings: discoverySettings(project, paired ? 'Claude Code' : 'Cloud agent'),
        })
        await h.work(undefined, codexBuilder())
        const state = await h.state()
        assert.match(state.autonomy!.sessions[0].reason, /already met/)
        assert.equal(state.runs.length, 0)
        assert.equal(h.head(), base)
      } finally {
        controller.abort()
        await loop
      }
    },
  )

for (const { paired, linked } of [
  { paired: false, linked: false },
  { paired: true, linked: false },
  { paired: false, linked: true },
  { paired: true, linked: true },
])
  test(
    (paired ? 'Paired' : 'Managed') +
      (linked ? ' linked' : '') +
      ' builds use native tools and publish only after approval',
    async (t) => {
      const { dir } = fixture(t)
      fakeCli(t, dir, paired ? 'Claude Code' : 'Codex')
      if (!linked) await makePair(dir)
      const h = await harness()
      t.after(h.close)
      const { controller, loop } = await connectRunner(h, paired)
      try {
        const large = paired && !linked
        if (large) {
          // Incompressible tracked assets force a multipart transfer through local R2.
          writeFileSync(join(h.repo, '.capture-test.bin'), randomBytes(workspacePartBytes + 1))
          git(h.repo, 'add', '-f', '.capture-test.bin')
          git(
            h.repo,
            '-c',
            'user.name=Test',
            '-c',
            'user.email=test@example.com',
            'commit',
            '-m',
            'Capture asset',
          )
          git(h.repo, 'push', h.remote, 'main')
        }
        let project = await h.api('projects', { path: 'test/trails' })
        if (linked) {
          const path = 'test/second'
          const { profile, base } = await h.api('projects/inspect', { path })
          project = await h.api('projects/' + project.id + '/repositories', {
            action: 'save',
            path,
            base,
            profile,
            readOnly: false,
            version: project.version,
          })
        }
        await h.api('runs', {
          project: project.id,
          version: project.version,
          goal: large
            ? 'Inspect the large fixture and change the background to orange'
            : 'Change the background to orange',
          criteria: '',
          layers: planned,
        })
        await h.work(undefined, codexBuilder())
        const [run] = (await h.state()).runs
        assert.equal(run.status, 'review', run.error)
        assert.equal(run.native, true)
        assert.equal(run.builderReport?.observation, 'Inspected checkout.')
        if (!linked) {
          assert.equal(
            (await h.state()).scenes?.[run.id]?.[0].id,
            'capture',
            run.checks?.join('\n'),
          )
          for (const side of ['before', 'after']) {
            const response = await h.request('media/' + run.id + '/scene-capture-' + side + '.png')
            assert.equal(response.status, 200)
            assert.equal(Buffer.from(await response.arrayBuffer()).readUInt32BE(16), 320)
          }
          assert(!run.diff!.includes('slopworks-before'))
        }
        if (paired)
          assert.equal(
            await h.media.head('handoffs/' + h.jobs[0].job + '/workspace-build.tar.gz'),
            null,
          )
        assert.match(run.diff!, /styles\/new.css/)
        assert.equal(h.head(), run.base)
        if (linked) assert.equal(run.repositories?.filter((r) => !!r.candidate).length, 2)
        await h.api('runs/' + run.id, { action: 'approve' })
        await h.work()
        assert.equal(h.head(), run.candidate)
        assert.equal(git(h.remote, 'show', 'HEAD:styles/new.css'), 'button{color:blue}')
      } finally {
        controller.abort()
        await loop
      }
    },
  )

test('identical and broken scene proposals leave the original app evidence available', async (t) => {
  const { dir, repo, base } = fixture(t)
  const project = connect(repo)
  writeFileSync(join(repo, 'color.js'), 'export default "blue"')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-am',
    'Change color',
  )
  const run: import('../src/model.ts').Run = {
    project: project.id,
    goal: 'Change color',
    criteria: '',
    provider: 'Codex',
    time: Date.now(),
    status: 'review',
    branch: 'main',
    revision: 1,
    id: 'review',
    base,
    candidate: git(repo, 'rev-parse', 'HEAD'),
    checks: ['Project build passed'],
    verification: { manual: 'Check the scene', media: 'stills', observations: [], tests: [] },
    sceneModule: 'export default function render(){document.body.textContent="Start"}',
  }
  const root = join(dir, run.id)
  mkdirSync(root)
  writeFileSync(join(root, 'desktop-before.png'), 'original')
  const signal = new AbortController().signal
  await captureAgentScene(project, run, root, signal)
  assert.match(run.checks!.at(-1)!, /identical/)
  run.sceneModule =
    'export default function render(){setTimeout(()=>{},5000);return new Promise(()=>{})}'
  await captureAgentScene(project, run, root, signal, 500)
  assert.match(run.checks!.at(-1)!, /Could not render/)
  assert.ok(existsSync(join(root, 'desktop-before.png')))
  assert.deepEqual(readScenes(dir, run), [])
})

async function makePair(dir: string) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } })
    for (const side of ['before', 'after']) {
      await page.setContent('<button>' + side + '</button>')
      await page.screenshot({ path: join(dir, side + '.png') })
    }
  } finally {
    await browser.close()
  }
}
test('incompatible and identical agent images keep the independent evidence', async (t) => {
  const { dir } = fixture(t)
  await makePair(dir)
  const before = readFileSync(join(dir, 'before.png'), 'base64')
  const run = {
    native: true,
    checks: ['Independent verification'],
    candidate: 'candidate',
    base: 'base',
  } as import('../src/model.ts').Run
  for (const after of [before, Buffer.from('invalid'.repeat(10)).toString('base64')]) {
    rememberCapture(run, { before, after })
    assert.equal(await publishCapture(run, dir, new AbortController().signal), undefined)
    assert(!existsSync(join(dir, 'scenes.json')))
    assert.equal(run.checks![0], 'Independent verification')
  }
})

test('Hosted native scene replay and proposed checks survive re-recording a manual review', async (t) => {
  const { dir, repo } = fixture(t)
  fakeCli(t, dir, 'Codex')
  const h = await harness()
  t.after(h.close)
  writeFileSync(
    join(h.repo, 'index.html'),
    `<button id="scene">Open</button><script type="module">import color from './color.js';document.querySelector('#scene').onclick=()=>document.body.style.background=color</script>`,
  )
  for (const name of ['color.js', 'private.txt'])
    writeFileSync(join(h.repo, name), readFileSync(join(repo, name)))
  git(h.repo, 'add', '.')
  git(h.repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Scene')
  git(h.repo, 'push', h.remote, 'main')
  const { controller, loop } = await connectRunner(h, true, 'Codex')
  try {
    const path = 'test/trails'
    const { profile, base } = await h.api('projects/inspect', { path })
    const p = await h.api('projects', { path, base, profile: { ...profile, agentChecks: true } })
    await h.api('runs', {
      project: p.id,
      goal: 'Change the hidden scene to blue',
      criteria: '',
      layers: planned,
    })
    let candidate: string | undefined
    for (const action of ['build', 'rerecord']) {
      await h.work()
      const [run] = (await h.state()).runs
      assert.equal(run.status, 'review', run.error)
      if (action === 'build') assert.equal(run.verification?.manual, 'Inspect the scene')
      else assert.equal(run.feature?.requirements[0].label, 'Reveal the blue scene')
      assert.equal(run.agentCapture?.id, 'agent', run.checks?.join('\n'))
      assert.equal(run.proposal?.claim, 'Node is available')
      const row = run.verification?.observations.find((o) => o.label.startsWith('Proposed check'))
      assert.equal(row?.before?.status, 'passed')
      assert.equal(row?.after?.status, 'passed')
      const images = await Promise.all(
        ['before', 'after'].map(async (side) => {
          const res = await h.request('media/' + run.id + '/scene-agent-' + side + '.png')
          assert.equal(res.status, 200)
          return Buffer.from(await res.arrayBuffer())
        }),
      )
      assert.notDeepEqual(images[0], images[1])
      assert.equal(images[0].readUInt32BE(16), 1280)
      assert.equal(h.head(), base)
      if (action === 'build') {
        candidate = run.candidate
        await h.api('runs/' + run.id, { action: 'rerecord' })
      } else assert.equal(run.candidate, candidate)
    }
  } finally {
    controller.abort()
    await loop
  }
})
