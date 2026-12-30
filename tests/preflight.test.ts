import { fullWorkflow } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, inspect } from '../server/git.ts'
import { Store } from '../server/store.ts'
import type { Builder } from '../server/builder.ts'
import { rehearseProject } from '../server/verify.ts'

function fixture(t: TestContext, files: Record<string, string>) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'baseline-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  mkdirSync(repo)
  for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text)
  writeFileSync(join(repo, '.gitignore'), 'node_modules\ndist\n')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const calls: string[] = []
  const builder: Builder = async (): Promise<Record<string, string>> => {
    calls.push('build')
    if (!files['main.ts']) return { 'index.html': '<h1>After</h1>' }
    return {
      'main.ts': 'document.body.innerHTML=\'<button style="position:fixed">After</button>\'',
    }
  }
  builder.ask = async () => {
    calls.push('plan')
    throw Error('Unexpected planning call')
  }
  const store = new Store(join(root, 'state'), builder)
  const { profile, base, note } = inspect(repo)
  const p = store.add(repo, profile, base)
  async function start() {
    const run = fullWorkflow(store.start(p.id, 'Update button', ''))
    await store.execute(run)
    return run
  }
  return { repo, p, base, store, start, calls, builder, note }
}

const html = '<body><script type="module" src="/main.ts"></script></body>'
const viteFiles = {
  'package.json': JSON.stringify({ devDependencies: { vite: '*' } }),
  'index.html': html,
  'main.ts': 'document.body.innerHTML=\'<button style="position:fixed">Before</button>\'',
}

test('unbuilt entry reports the missing module before planning or implementation', async (t) => {
  const { start, calls, repo } = fixture(t, { 'index.html': html, 'main.ts': 'void 0' })
  const run = await start()
  assert.equal(run.status, 'failed')
  assert.match(run.error!, /Baseline check failed.*Failed to load \/main.ts.*build/)
  assert.doesNotMatch(run.error!, /TimeoutError/)
  assert.deepEqual(calls, [])
  assert.equal(run.usage?.calls ?? 0, 0)
  assert.equal(run.saved, undefined)
  assert.equal(git(repo, 'for-each-ref', 'refs/slopworks/'), '')
})

test('missing Vite dependencies and failed builds stop before any provider call', async (t) => {
  const { repo, start, calls, note } = fixture(t, viteFiles)
  assert.match(note, /Local Vite project/)
  assert.match(note, /Test setup/)
  assert.match((await start()).error!, /Vite build needs dependencies/)
  const bin = join(repo, 'node_modules/vite/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'vite.js'), "console.error('syntax error in main.ts'); process.exit(1)")
  assert.match((await start()).error!, /Vite build failed.*syntax error in main.ts/)
  assert.deepEqual(calls, [])
})

test('local Vite runs on each isolated revision and a fixed screen counts as visible', async (t) => {
  const { repo, start, builder, p, base, calls } = fixture(t, viteFiles)
  delete builder.ask
  const modules = join(repo, 'node_modules')
  const bin = join(modules, 'vendor/vite/bin')
  mkdirSync(bin, { recursive: true })
  symlinkSync('vendor/vite', join(modules, 'vite'))
  // Minimal CLI double with pnpm-style relative links. Only the generated
  // directory has runnable scripts, and no output can land in the checkout.
  writeFileSync(
    join(bin, 'vite.js'),
    `
    const fs=require('node:fs'),path=require('node:path')
    if(process.argv[2]!=='build'||fs.existsSync('.git'))process.exit(2)
    fs.writeFileSync('node_modules/touched','built')
    const out=process.argv[process.argv.indexOf('--outDir')+1]
    fs.writeFileSync(path.join(out,'index.html'),fs.readFileSync('index.html','utf8').replace('main.ts','main.js'))
    fs.copyFileSync('main.ts',path.join(out,'main.js'))
  `,
  )
  const result = await rehearseProject(p, base, AbortSignal.timeout(30000), 'observe')
  assert.deepEqual(result.checks, ['Local Vite build', 'desktop', 'mobile'])
  assert.match(result.observation!, /Before/)
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(calls, ['build'])
  assert.deepEqual(
    run.checks?.filter((check) => check.includes('Vite')),
    ['Before · Local Vite build passed', 'After · Local Vite build passed'],
  )
  assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
  assert.equal(existsSync(join(modules, 'touched')), false)
  assert.equal(existsSync(join(repo, 'dist')), false)
})

test('a mobile layout change is an observation, even with runtime sharing', async (t) => {
  const { start, p, builder, calls } = fixture(t, {
    'index.html':
      '<h1>Title</h1><script>if(innerWidth<600)document.body.style.width="1200px"</script>',
  })
  delete builder.ask
  p.shareRuntime = true
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  const mobile = run.verification!.observations.find(
    (r) => r.label === 'mobile · Horizontal overflow',
  )!
  assert.equal(mobile.before?.status, 'observed')
  assert.notEqual(mobile.before?.value, '0 px')
  assert.equal(mobile.after?.value, '0 px')
  assert.deepEqual(calls, ['build'])
})

test('startup exceptions are reported even when no reproduction was requested', async (t) => {
  const { start, builder } = fixture(t, {
    'index.html': '<script>throw Error("missing renderer")</script>',
  })
  delete builder.ask
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  assert.ok(
    run.verification!.observations.some(
      (r) => r.before?.detail === 'missing renderer' && r.after?.status === 'passed',
    ),
  )
})

test('setup failures block before implementation, empty pages and old body defaults do not', async (t) => {
  const { start, calls, p, builder } = fixture(t, {
    'index.html': '<body><script>void 0</script></body>',
  })
  p.runner = {
    kind: 'browser',
    steps: [{ visible: 'body' }, { visible: 'body' }],
    setup: ['node', '-e', "console.error('setup broken');process.exit(1)"],
  }
  p.visible = ['body']
  assert.match((await start()).error!, /Baseline check failed.*setup broken/)
  assert.deepEqual(calls, [])
  delete builder.ask
  delete p.runner.setup
  const run = await start()
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(calls, ['build'])
})
