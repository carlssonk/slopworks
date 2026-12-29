import { serve } from '@hono/node-server'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api } from '../server/api.ts'
import { git } from '../server/git.ts'
import { Store } from '../server/store.ts'
import type { Builder } from '../server/builder.ts'

// Real Git, Chromium and verifier, scripted replies. The only writable project
// is a disposable copy with a failure when submitting a second hike.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-objective-demo-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
const repo = join(root, 'trail')
mkdirSync(repo)
const original = readFileSync('examples/browser/index.html', 'utf8')
const broken = original.replace(
  'event.preventDefault()',
  `event.preventDefault()
    if (document.querySelector('li')) throw Error('A previous hike already exists')`,
)
writeFileSync(join(repo, 'index.html'), broken)
git(repo, 'init', '-b', 'main')
git(repo, 'add', '.')
git(repo, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '-m', 'Trail log')
const builder: Builder = async () => ({ 'index.html': original })
builder.ask = async (prompt) => {
  if (prompt.includes('Discuss the project')) {
    const input = JSON.parse(prompt.split('\n').at(-1)!)
    return JSON.stringify(
      input.history.length
        ? {
            reply:
              'I’ve drafted a fix that keeps both hikes visible. Edit the wording before starting.',
            goal: 'Fix the second-entry crash. Show both hikes with the newest first.',
          }
        : {
            reply:
              'The submit handler throws if a list item already exists. Should a second hike replace the first or appear above it?',
            goal: '',
          },
    )
  }
  if (prompt.includes('Refine the owner')) {
    const input = JSON.parse(prompt.split('\n').at(-1)!)
    return JSON.stringify({
      goal: 'Fix the second-entry crash. Logging a new hike should show both hikes, with the newest first, on desktop and mobile.',
      assumption: 'This demo covers one visit. Saving hikes between visits would expand the scope.',
      questions:
        input.answers.length || !prompt.includes('Interview the owner')
          ? []
          : ['Should a second hike replace the first or appear above it?'],
    })
  }
  if (prompt.includes('Independently attempt'))
    return JSON.stringify({
      verdict: 'clear',
      finding: 'Both entries appear in the expected order. The demo only adds two hikes.',
      check: 'Log a third hike and confirm that all three remain visible.',
    })
  if (prompt.includes('Before implementation'))
    return JSON.stringify([
      {
        label: 'A second hike appears above the first without a crash',
        interactive: true,
        reproduce: true,
        navigation: [
          { fill: 'form input', value: 'Sample entry' },
          { click: 'form button' },
          { text: 'Sample entry' },
        ],
      },
    ])
  return JSON.stringify([
    { fill: 'form input', value: 'Reine' },
    { click: 'form button' },
    { test: 1, text: 'Reine' },
    { test: 1, text: 'Sample entry' },
    { test: 1, visible: 'li:first-child:has-text("Reine")' },
    { test: 1, count: 'li', equals: 2 },
  ])
}
const store = new Store(root, builder)
const project = store.add(repo)
project.name = 'Trail log · Scripted crash demo'
store.save()
const port = Number(process.env.PORT ?? 4333)
const app = api(store, port)
serve(
  {
    port,
    hostname: '127.0.0.1',
    fetch: async (req) => {
      if (req.method === 'POST') {
        const path = new URL(req.url).pathname
        const input = await req
          .clone()
          .json()
          .catch(() => null)
        const allowed =
          path === '/api/projects/' + project.id + '/refine' ||
          path === '/api/projects/' + project.id + '/context' ||
          path === '/api/projects/' + project.id + '/memory' ||
          /^\/api\/runs\/[a-f0-9-]+\/outcome$/.test(path) ||
          (path === '/api/runs' && input?.project === project.id && !input.mode) ||
          (/^\/api\/runs\/[a-f0-9-]+$/.test(path) &&
            ['approve', 'reject', 'cancel', 'dismiss'].includes(input?.action))
        if (!allowed)
          return Response.json(
            { error: 'This preview only supports the scripted second-hike objective.' },
            { status: 400 },
          )
      }
      return app.fetch(req)
    },
  },
  () =>
    console.log(
      'Open http://127.0.0.1:' +
        port +
        ' and choose New task. Ask “Why does the second hike crash?” and press Enter.',
    ),
)
