// Explicit, metered smoke test. Never part of the offline test glob.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'
import { readScenes } from '../server/scenes.ts'
import { signedIn } from '../server/subscriptions.ts'

async function validate(agent: 'Codex' | 'Claude Code', phase: string) {
  assert(signedIn(agent), 'Subscription login required for ' + agent)
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-live-'))
  try {
    const repo = join(root, 'trails')
    cpSync('examples/browser', repo, { recursive: true })
    mkdirSync(join(repo, 'tools'))
    const marker = randomBytes(6).toString('hex')
    writeFileSync(
      join(repo, 'tools/probe.mjs'),
      `console.log(Buffer.from('${Buffer.from(marker).toString('base64')}','base64').toString())`,
    )
    writeFileSync(
      join(repo, 'tools/capture.mjs'),
      `import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
const browser=await chromium.launch()
try{
 const page=await browser.newPage({viewport:{width:960,height:600}})
 await page.goto(pathToFileURL('index.html').href)
 await page.locator('input').fill('Reinebringen')
 await page.locator('button').click()
 await page.screenshot({path:process.argv[2]})
}finally{await browser.close()}`,
    )
    git(repo, 'init', '-b', 'main')
    git(repo, 'add', '.')
    git(
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'Trail log',
    )
    const base = git(repo, 'rev-parse', 'HEAD')
    const store = new Store(join(root, 'data'))
    store.state.localAgent = agent
    const p = store.add(repo)
    const signal = AbortSignal.timeout(120000)
    if (phase === 'plan') {
      const output = await store.refine(
        p.id,
        {
          message:
            'Run node tools/probe.mjs and tell me its exact output and what the capture utility does. No edits.',
          goal: '',
          version: p.version,
          agent: store.agent,
          evidence: '',
          answers: [],
          criteria: '',
          interview: false,
        },
        signal,
      )
      assert('reply' in output && output.reply.includes(marker), 'Missing generated probe result')
      assert.equal(store.state.runs.length, 0)
    } else {
      const pw = realpathSync('node_modules/playwright')
      cpSync(pw, join(repo, 'node_modules/playwright'), { recursive: true })
      cpSync(
        realpathSync(join(pw, '../playwright-core')),
        join(repo, 'node_modules/playwright-core'),
        { recursive: true },
      )
      writeFileSync(join(repo, '.git/info/exclude'), 'node_modules/\n')
      const run = store.start(
        p.id,
        'Visually highlight the newest logged hike with a warm yellow background. Keep existing behavior. Use the existing capture utility to show the same logged hike before and after. Only change index.html.',
        '',
      )
      await store.execute(run)
      assert.equal(run.status, 'review', run.error)
      assert.equal(git(repo, 'diff', '--name-only', base, run.candidate!), 'index.html')
      assert(
        readScenes(store.dir, run).some((s) => s.id === 'capture'),
        'Missing matched captures',
      )
    }
    assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
    assert.equal(git(repo, 'status', '--porcelain'), '')
    console.log(agent, phase, 'passed, original unchanged')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const [phase, provider] = process.argv.slice(2)
if (!['plan', 'build'].includes(phase) || !['Codex', 'Claude Code'].includes(provider))
  throw Error('Choose plan or build and a subscription CLI.')
await validate(provider as 'Codex' | 'Claude Code', phase)
