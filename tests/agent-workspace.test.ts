import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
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
if(input.includes('Before implementation')){
 send({edits:[{path:'verification.json',content:JSON.stringify([{label:'Inspect the scene',interactive:false,manual:true}])}]})
}else{
 assert(input.includes('disposable Git checkout'))
 assert(args.includes(claude?'--dangerously-skip-permissions':'--dangerously-bypass-approvals-and-sandbox'))
 assert(!args.some(a=>['--tools','--disable','--no-subagents','--ignore-user-config','--sandbox','--strict-mcp-config'].includes(a)))
 if(input.includes('Inspect the large fixture')){
   assert.equal(fs.statSync('.capture-test.bin').size,${workspacePartBytes + 1})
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
   fs.writeFileSync('color.js','export default "blue"')
   git('-c','user.name=Test','-c','user.email=test@example.com','commit','-am','Blue')
   fs.renameSync('private.txt','renamed.txt')
   git('add','renamed.txt')
 }else{
   fs.appendFileSync('index.html','<style>body{background:orange}</style>')
 }
 fs.mkdirSync('styles')
 fs.writeFileSync('styles/new.css','button{color:blue}')
 send({commands:['git remote'],observation:'Inspected checkout.'})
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
      const run = store.start(project.id, 'Make the scene blue', '')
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
      const h = await harness()
      t.after(h.close)
      const controller = new AbortController()
      let loop: Promise<void> | undefined
      if (paired) {
        const info = { agents: ['Claude Code' as const], slots: 1, name: 'Native', native: true }
        const { code } = await h.api('runners/pair', {})
        const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
        const machine = (await h.state()).machines![0]
        await h.api('settings', {
          timeout: 5,
          target: { machine: machine.id, agent: 'Claude Code' },
        })
        loop = listen({ url: h.url, secret }, info, controller.signal, undefined, 80)
      }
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
        })
        await h.work(undefined, codexBuilder())
        const [run] = (await h.state()).runs
        assert.equal(run.status, 'review', run.error)
        assert.equal(run.native, true)
        assert.equal(run.builderReport?.observation, 'Inspected checkout.')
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
