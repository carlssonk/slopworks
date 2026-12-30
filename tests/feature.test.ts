import { planned, everything } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import type { View } from '../src/model.ts'
import { verify } from '../server/verify.ts'
import type { WebHost } from '../server/providers/browser.ts'
import { git, blob } from '../server/git.ts'
import { Store } from '../server/store.ts'
import { featureSchema, parseAcceptance } from '../server/feature.ts'
import { demonstrate } from '../server/providers/demo.ts'
import type { Builder } from '../server/builder.ts'

const requirements = [{ label: 'Remove one selected hike and keep another', interactive: true }]
function fixture(t: TestContext, builder: Builder) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-proof-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  cpSync('examples/browser', repo, { recursive: true })
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const store = new Store(root, builder)
  const p = store.add(repo)
  p.runner = {
    kind: 'browser',
    steps: [
      { fill: 'form input', value: 'Sample entry' },
      { click: 'form button' },
      { text: 'Sample entry' },
    ],
  }
  return { store, p, repo }
}

test('replays a removal, repairs a broken control once and approves the verified commit', async (t) => {
  let builds = 0,
    plans = 0
  const builder: Builder = async (p, r, start) => {
    builds++
    assert.equal(r.effort, builds === 1 ? 'standard' : 'high')
    assert.deepEqual(r.requirements, requirements)
    const source = blob(p.path, start, 'index.html').toString()
    if (builds === 1)
      return {
        'index.html': source.replace(
          "document.querySelector('ul').prepend(item)",
          `
    const btn=document.createElement('button')
    btn.textContent='Remove'
    btn.onclick=()=>{}
    item.append(btn)
    document.querySelector('ul').prepend(item)`,
        ),
      }
    assert.match(r.repairReason!, /absent/)
    return {
      'index.html': source.replace(
        'btn.onclick=()=>{}',
        'btn.onclick=()=>{if(confirm("Remove?"))item.remove()}',
      ),
    }
  }
  builder.ask = async (prompt, _signal, effort) => {
    if (prompt.includes('Independently attempt')) {
      assert.equal(effort, 'high')
      return JSON.stringify({
        verdict: 'clear',
        finding: 'Removal verified.',
        check: 'Check cancellation.',
      })
    }
    assert.equal(effort, 'standard')
    if (prompt.includes('Before implementation')) {
      assert.equal(builds, 0)
      return JSON.stringify(requirements)
    }
    plans++
    assert.match(prompt, /mobile after regression/)
    assert.match(prompt, /btn.onclick/)
    return JSON.stringify([
      { fill: 'form input', value: 'Second hike' },
      { click: 'form button' },
      { test: 1, text: 'Sample entry' },
      { click: 'li:has-text("Sample entry") button' },
      { test: 1, absent: 'Sample entry' },
      { test: 1, text: 'Second hike' },
    ])
  }
  const { store, p, repo } = fixture(t, builder)
  const run = store.start(p.id, 'Remove hikes', '', undefined, undefined, {
    layers: everything,
    effort: 'auto',
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(builds, 2)
  assert.equal(plans, 1)
  assert.equal(run.repaired, true)
  assert.equal(run.challenge?.verdict, 'clear')
  assert.equal(run.effort, 'high')
  assert.deepEqual(run.feature?.requirements, requirements)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.base)
  for (const view of ['desktop', 'mobile'])
    for (const side of ['before', 'after']) {
      assert.ok(statSync(join(store.dir, run.id, view + '-' + side + '.webm')).size)
    }
  store.decide(run.id, 'approve', '')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), run.candidate)
})
test('re-recording retries an ambiguous selector once and never edits the saved candidate', async (t) => {
  let plans = 0,
    broken = false
  const builder: Builder = async () => {
    throw Error('must not edit')
  }
  builder.ask = async (prompt) => {
    if (prompt.includes('Before implementation'))
      return JSON.stringify([{ label: 'Switch to dark mode', interactive: true }])
    if (++plans === 2) assert.match(prompt, /Observed UI/)
    return JSON.stringify([
      { click: plans === 1 ? 'button' : '#theme' },
      { test: 1, tone: broken ? 'light' : 'dark' },
    ])
  }
  const { store, p, repo } = fixture(t, builder)
  const original = store.start(p.id, 'Add dark mode', '', undefined, undefined, { sample: true })
  await store.execute(original, {
    'index.html':
      blob(repo, original.base, 'index.html').toString() +
      '<button id="theme" onclick="document.body.style.background=\'#161616\'">Dark mode</button>',
  })
  assert.equal(original.status, 'review', original.error)
  const next = store.start(p.id, original.goal, '', original.id, undefined, { rerecord: true })
  await store.execute(next)
  assert.equal(next.status, 'review', next.error)
  assert.equal(plans, 2)
  assert.equal(next.candidate, original.candidate)
  assert.equal(next.diff, original.diff)
  assert.equal(store.run(original.id).status, 'revised')
  broken = true
  const failed = store.start(p.id, next.goal, '', next.id, undefined, { rerecord: true })
  await store.execute(failed)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error!, /Expected.*tone/)
  assert.equal(store.run(next.id).status, 'review')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), original.base)
})
test('proof rejects scripts, missing outcomes and no-op controls even with a visible button', async (t) => {
  for (const steps of [
    [],
    [{ click: 'button' }],
    [{ test: 1, visible: 'button' }],
    [{ script: 'go()' }, { test: 1, visible: 'button' }],
  ]) {
    assert.equal(featureSchema.safeParse({ requirements, steps }).success, false)
  }
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<button>Remove</button><li>Entry</li>')
  const feature = featureSchema.parse({
    requirements,
    steps: [{ click: 'button' }, { test: 1, visible: 'button' }],
  })
  await assert.rejects(
    demonstrate(page, feature, new AbortController().signal),
    /No observable change/,
  )
})

test('acceptance preserves detailed labels and diagnoses malformed criteria', () => {
  const criteria = [167, 112, 86, 111].map((length, i) => ({
    label: 'a'.repeat(length),
    interactive: i === 1 || i === 2,
  }))
  assert.deepEqual(parseAcceptance(JSON.stringify(criteria)), criteria)
  assert.throws(() => parseAcceptance('invalid'), /invalid JSON/)
  assert.throws(() => parseAcceptance('[]'), /1–5/)
  assert.throws(
    () => parseAcceptance(JSON.stringify([criteria[0], { label: 'Click', interactive: 'yes' }])),
    /criterion 2.*true or false/,
  )
  assert.throws(
    () => parseAcceptance(JSON.stringify([{ ...criteria[0], script: 'no' }])),
    /criterion 1.*only/,
  )
})

const starChecks = [
  { label: 'Starring an entry marks it', interactive: true },
  { label: "Marking one entry leaves other entries' marked state unchanged", interactive: true },
]
const selectStar = { click: '#first' }
const marked = { test: 1, selector: '#first', attribute: 'aria-pressed', value: 'true' }
const stable = { test: 2, selector: '#second', attribute: 'aria-pressed', value: 'false' }
const preserve = { ...stable, unchangedDuring: 1 }

test('an unchanged star requires a real change on that click and matching state before and after', async (t) => {
  const plan = (steps: unknown[]) => featureSchema.safeParse({ requirements: starChecks, steps })
  for (const steps of [
    [selectStar, marked, { ...preserve, unchangedDuring: 2 }],
    [selectStar, marked, { click: '#second' }, preserve],
    [selectStar, marked, { reload: true }, preserve],
    [selectStar, marked, { test: 2, unchangedDuring: 1, hidden: '.missing' }],
    [selectStar, marked, { test: 2, unchangedDuring: 1, script: 'unsafe' }],
  ])
    assert.equal(plan(steps).success, false)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const run = async (
    initial: string,
    other: string,
    onClick: string,
    steps: unknown[] = [selectStar, preserve, marked],
  ) => {
    await page.setContent(`<button id="first" aria-pressed="${initial}" onclick="${onClick}">Star A</button>
    <button id="second" aria-pressed="${other}">Star B</button>`)
    return demonstrate(
      page,
      featureSchema.parse({ requirements: starChecks, steps }),
      new AbortController().signal,
    )
  }
  const toggle = "this.setAttribute('aria-pressed','true')"
  await assert.rejects(
    run(
      'false',
      'false',
      toggle + ";document.querySelector('#second').setAttribute('aria-pressed','true')",
    ),
    /Expected .*#second/,
  )
  await assert.rejects(
    run(
      'false',
      'true',
      toggle + ";document.querySelector('#second').setAttribute('aria-pressed','false')",
    ),
    /before the action/,
  )
  await assert.rejects(run('true', 'false', ''), /No observable change/)
  await assert.rejects(
    run('false', 'false', toggle, [selectStar, marked, selectStar, marked, preserve]),
    /No observable change/,
  )
})

test('an incomplete star demo gets one corrected plan and no code repair on desktop and mobile', async (t) => {
  let builds = 0,
    plans = 0
  const builder: Builder = async (p, _r, start) => {
    builds++
    return {
      'index.html':
        blob(p.path, start, 'index.html').toString() +
        `<button id="first" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">Star A</button>
      <button id="second" aria-pressed="false">Star B</button>`,
    }
  }
  builder.ask = async (prompt, _signal, effort) => {
    assert.equal(effort, plans === 1 ? 'high' : 'standard')
    if (prompt.includes('Before implementation')) return JSON.stringify(starChecks)
    assert.match(prompt, /unchangedDuring/)
    if (++plans === 1) return JSON.stringify([selectStar, marked, stable])
    assert.match(prompt, /No observable change demonstrated/)
    return JSON.stringify([selectStar, preserve, marked])
  }
  const { store, p } = fixture(t, builder)
  const run = store.start(p.id, 'Add a way to star entries', '', undefined, undefined, {
    layers: planned,
    effort: 'auto',
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(plans, 2)
  assert.equal(builds, 1)
  assert.ok(!run.repaired)
  assert.equal(run.autoEffort?.replanned, true)
  assert.equal(run.effort, 'standard')
  assert.equal(run.challenge, undefined)
  assert.deepEqual(run.feature?.requirements, starChecks)
  assert.deepEqual(run.feature?.steps, [selectStar, preserve, marked])
  for (const view of ['desktop', 'mobile'])
    assert.ok(statSync(join(store.dir, run.id, view + '-after.webm')).size)
})

async function validateSubmission(t: TestContext, reproduce: boolean) {
  const calls: string[] = []
  const builder: Builder = async (p, run, sha) => {
    assert.equal(run.effort, reproduce ? 'standard' : undefined)
    calls.push('build')
    return {
      'index.html': blob(p.path, sha, 'index.html')
        .toString()
        .replace(
          'event.preventDefault()',
          `event.preventDefault()
         if (!document.querySelector('input').value.trim()) {
           document.querySelector('form').after('Enter a hike name')
           return
         }`,
        ),
    }
  }
  builder.ask = async (prompt, _signal, effort) => {
    assert.equal(effort, reproduce ? 'high' : undefined)
    if (prompt.includes('Before implementation')) {
      calls.push('criteria')
      return JSON.stringify([{ label: 'Explain a blank submission', interactive: true }])
    }
    calls.push('demo')
    return JSON.stringify([
      { fill: 'form input', value: '   ' },
      { click: 'form button' },
      { test: 1, text: 'Enter a hike name' },
      { test: 1, visible: 'li:only-child', unchangedDuring: 1 },
    ])
  }
  const { store, p } = fixture(t, builder)
  const run = store.start(p.id, 'Explain a blank submission', '', undefined, undefined, {
    layers: planned,
    ...(reproduce ? { effort: 'auto' as const, defect: true } : {}),
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.deepEqual(calls, ['criteria', 'build', 'demo'])
  assert.equal(run.challenge, undefined)
  assert.ok(!run.checks?.includes('Visible change detected'))
  for (const view of ['desktop', 'mobile']) {
    assert.ok(
      run.checks?.some((check) => check.includes('Behavior change on ' + view + ' · Demo step 3')),
    )
    const image = (side: string) =>
      readFileSync(join(store.dir, run.id, view + '-' + side + '.png'))
    assert.deepEqual(image('before'), image('after'))
  }
}

test('A run accepts a new validation result with identical captures and no extra plan or repair', (t) =>
  validateSubmission(t, false))

test('Auto uses high effort only for planning the bug reproduction when the fix passes', (t) =>
  validateSubmission(t, true))

test('verification compares the pinned base after reload and preserves baseline media during replay', async (t) => {
  const { store, p } = fixture(t, async () => {
    throw Error('unexpected build')
  })
  const run = store.start(p.id, 'Remember the saved selection', '')
  const dir = join(store.dir, run.id)
  const timings = new Map<View, number[]>()
  const visits: string[] = []
  let fault: 'script' | 'drift' | undefined
  const signal = new AbortController().signal
  p.visible = ['button']
  p.runner = { kind: 'browser', steps: [{ visible: 'button' }], web: { port: 8080, path: '/' } }
  const host: WebHost = async (sha, visit) => {
    visits.push(sha)
    if (sha !== run.base) saved = recording()
    const baseFault = sha === run.base && visits.at(-2) === 'persist' ? fault : undefined
    const source = `<button onclick="save()">${baseFault === 'drift' ? 'Other' : 'Select'}</button><output></output>
      <script>
      const out = document.querySelector('output')
      out.textContent = localStorage.choice || ''
      function save(){
        ${baseFault === 'script' ? "throw Error('Broken selection')" : ''}
        out.textContent = 'Selected'
        ${sha === 'persist' ? "localStorage.choice = 'Selected'" : ''}
      }
      </script><!-- ${sha} -->`
    await visit({
      entry: 'index.html',
      request: async () => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: Buffer.from(source).toString('base64'),
      }),
    })
    return ['App ready']
  }
  let saved: Buffer | undefined
  const recording = () => readFileSync(join(dir, 'desktop-before.webm'))
  const after = (sha: string, reload: boolean, interactive = true) => {
    run.candidate = sha
    run.feature = featureSchema.parse({
      requirements: [{ label: 'Keep selection', interactive }],
      steps: [
        { click: 'button' },
        ...(reload ? [{ reload: true }] : []),
        { test: 1, text: 'Selected' },
      ],
    })
    return verify(p, run, dir, signal, undefined, host, timings)
  }
  const checks = await after('persist', true)
  assert.deepEqual(visits, [run.base, 'persist', run.base])
  assert.equal(checks.filter((c) => c.includes('Demo step 3')).length, 2)
  assert.equal(timings.size, 2)
  assert.deepEqual(recording(), saved)
  assert.ok((await after('comment', false)).includes('Captured views are identical'))
  await assert.rejects(after(run.base, false), /No new changes/)
  await assert.rejects(after('comment', true), /Feature step 3 failed.*Expected/)
  assert.ok((await after('persist', true, false)).includes('Captured views are identical'))
  fault = 'script'
  await after('persist', true)
  assert.ok(run.verification?.observations.some((row) => row.before?.status === 'unavailable'))
  run.defect = true
  await assert.rejects(
    after('persist', true),
    /Baseline replay failed.*Browser error.*Broken selection/,
  )
  fault = 'drift'
  await assert.rejects(after('persist', true), /starting view changed during baseline replay/)
  assert.deepEqual(recording(), saved)
})

test('baseline proof excludes target failures, selector renames and preservation assertions', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const signal = new AbortController().signal
  const feature = featureSchema.parse({
    requirements: starChecks,
    steps: [selectStar, marked, preserve],
  })
  const setup = async (id: string, changeOther = false) => {
    await page.setContent(`<button id="${id}" aria-pressed="false" onclick="
      this.setAttribute('aria-pressed','true')
      ${changeOther ? "document.querySelector('#second').setAttribute('aria-pressed','true')" : ''}
    ">Star A</button><button id="second" aria-pressed="false">Star B</button>`)
  }
  const transitions = new Map<number, string>()
  await setup('first')
  await demonstrate(page, feature, signal, { record: transitions })
  assert.deepEqual([...transitions.keys()], [1])
  const replay = () => demonstrate(page, feature, signal, { replay: transitions })
  await setup('different')
  await assert.rejects(replay(), /Feature step 1 failed/)
  await setup('first', true)
  await assert.rejects(replay(), /Feature step 3 failed.*Expected/)

  // Both buttons still toggle. Only the result selector was renamed.
  const renamed = featureSchema.parse({
    requirements: [starChecks[0]],
    steps: [{ click: 'button:first-child' }, marked],
  })
  transitions.clear()
  await setup('first')
  await demonstrate(page, renamed, signal, { record: transitions })
  await setup('different')
  await assert.rejects(
    demonstrate(page, renamed, signal, { replay: transitions }),
    /Feature step 2 failed.*Expected/,
  )
})
