import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { featureSchema, parseAcceptance } from '../server/feature.ts'
import { isolateClipboard } from '../server/providers/clipboard.ts'
import { demonstrate } from '../server/providers/demo.ts'
import { verify } from '../server/verify.ts'
import { git, propose } from '../server/git.ts'
import { fixture } from './studio-fixture.ts'

const write = { label: 'Copy the exact export', interactive: true, clipboard: 'write' }
const denied = { ...write, label: 'Offer a fallback on denial', clipboard: 'fallback' }
const copy = { click: '#copy' }
const text = '  First\nSecond  '
const expected = { test: 1, clipboard: text }

test('a clipboard criterion needs a fresh action and exact assertion on every applicable screen', () => {
  const valid = (steps: unknown[], requirements: unknown[] = [write]) =>
    featureSchema.safeParse({ requirements, steps }).success
  assert.ok(valid([copy, expected]))
  assert.ok(valid([{ ...copy, view: 'mobile' }, expected], [{ ...write, view: 'mobile' }]))
  assert.ok(!valid([copy, expected], [{ ...write, interactive: false }]))
  assert.ok(!valid([copy, expected], [{ ...write, clipboard: 'read' }]))
  assert.ok(!valid([copy, expected], [{ ...write, view: 'tablet' }]))
  assert.ok(!valid([copy, expected], [{ label: 'No copy requested', interactive: true }]))
  for (const steps of [
    [copy, { test: 1, text: 'Copied' }],
    [{ ...copy, view: 'desktop' }, expected],
    [copy, { ...expected, view: 'mobile' }],
    [copy, { reload: true }, expected],
    [copy, expected, expected],
    [copy, { ...expected, clipboard: '' }],
    [copy, { ...expected, clipboard: 'x'.repeat(2049) }],
    [copy, { ...expected, unchangedDuring: 1 }],
  ])
    assert.ok(!valid(steps))
  assert.ok(
    !valid(
      [copy, expected, { test: 2, visible: '#other', unchangedDuring: 1 }],
      [
        { ...write, view: 'desktop' },
        { label: 'Both', interactive: true },
      ],
    ),
  )
  assert.deepEqual(parseAcceptance(JSON.stringify([write, denied])), [write, denied])
})

test('scoped controls, exact writes and denied prompts replay against the pinned base on both screens', async (t) => {
  const { store, root, p, repo } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const html = (
    payload: string,
  ) => `<style>@media(max-width:600px){#desktop{display:none}}@media(min-width:601px){#mobile{display:none}}</style>
    <button id="desktop" onclick="this.textContent='Used'">Shortcut</button>
    <span id="mobile">Touch controls</span>
    <button id="copy">Copy</button>
    <script>
    const clipboard = navigator.clipboard
    document.querySelector('#copy').onclick=async()=>{
      const payload=${JSON.stringify(payload)}
      try { await clipboard.writeText(payload) }
      catch { prompt('Copy manually',payload) }
    }
    </script>`
  writeFileSync(join(repo, 'index.html'), html('Old export'))
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-am',
    'Existing copy',
  )
  p.visible = ['#copy']
  p.runner = { kind: 'browser', steps: [{ visible: '#copy' }] }
  const run = store.start(p.id, 'Fix exported text', '')
  run.candidate = propose(p, run, run.base, { 'index.html': html(text) })
  run.feature = featureSchema.parse({
    requirements: [
      write,
      denied,
      { label: 'Use shortcut', interactive: true, view: 'desktop' },
      { label: 'Show touch hint', interactive: false, view: 'mobile' },
    ],
    steps: [
      { click: '#desktop', view: 'desktop' },
      { test: 3, text: 'Used' },
      { test: 4, visible: '#mobile' },
      copy,
      expected,
      copy,
      { test: 2, clipboard: text },
    ],
  })
  const checks = await verify(p, run, join(root, run.id), new AbortController().signal)
  assert.equal(checks.filter((c) => c.includes('Demo step 5')).length, 2)
  assert.equal(checks.filter((c) => c.includes('Exact text verified')).length, 2)
  assert.ok(!checks.includes('Visible change detected'))
})

test('copy proof rejects a toast, a stale write, wrong whitespace and a wrong fallback', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await isolateClipboard(page)
  const signal = new AbortController().signal
  const verifyAction = async (handler: string, requirement = write, repeat = false) => {
    await page.goto(
      'data:text/html,' +
        encodeURIComponent(`<button id="copy">Copy</button><button id="none">Other</button>
    <script>const text=${JSON.stringify(text)}
    document.querySelector('#copy').onclick=async function(){${handler}}</script>`),
    )
    const steps = repeat ? [copy, expected, { click: '#none' }, expected] : [copy, expected]
    return demonstrate(page, featureSchema.parse({ requirements: [requirement], steps }), signal)
  }
  await assert.rejects(verifyAction("this.textContent='Copied'"), /Feature step 2 failed/)
  await assert.rejects(
    verifyAction('await navigator.clipboard.writeText(text.trim())'),
    /Feature step 2 failed/,
  )
  await assert.rejects(
    verifyAction('await navigator.clipboard.writeText(text)', write, true),
    /Feature step 4 failed/,
  )
  const denial = 'try {await navigator.clipboard.writeText(text)} catch {'
  await assert.rejects(
    verifyAction(denial + "prompt('Copy', 'wrong')}", denied),
    /Feature step 2 failed/,
  )
  await verifyAction(
    denial +
      `const area=document.createElement('textarea')
  document.body.append(area);area.value=text;area.select();document.execCommand('copy')}`,
    denied,
  )
})

test('desktop-only copy can prove a change while a broken shared mobile check still fails', async (t) => {
  const { store, root, p } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  p.visible = ['h1']
  p.runner = { kind: 'browser', steps: [{ visible: 'h1' }], web: { port: 4173, path: '/' } }
  const run = store.start(p.id, 'Correct desktop shortcut output', '')
  run.candidate = 'fixed'
  run.feature = featureSchema.parse({
    requirements: [
      { ...write, view: 'desktop' },
      { label: 'Show the shared footer', interactive: false },
    ],
    steps: [{ ...copy, view: 'desktop' }, expected, { test: 2, visible: 'footer' }],
  })
  const check = () =>
    verify(
      p,
      run,
      join(root, run.id),
      new AbortController().signal,
      undefined,
      async (sha, visit) => {
        const html = `<style>@media(max-width:600px){#copy${sha === 'broken' ? ',footer' : ''}{display:none}}</style>
      <h1>Page</h1><button id="copy">Copy</button><footer>Shared</footer>
      <script>document.querySelector('#copy').onclick=()=>navigator.clipboard.writeText(${JSON.stringify(sha === run.base ? 'old' : text)})</script>`
        await visit({
          entry: 'index.html',
          request: async () => ({
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: Buffer.from(html).toString('base64'),
          }),
        })
        return ['App ready']
      },
    )
  const checks = await check()
  assert.ok(checks.some((c) => c.includes('Behavior change on desktop')))
  assert.ok(!checks.some((c) => c.includes('Behavior change on mobile')))
  run.candidate = 'broken'
  await assert.rejects(check(), /Feature step 3 failed.*footer/)
})
