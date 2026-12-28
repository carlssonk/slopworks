import { mkdtempSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../server/git.ts'
import { instructions, type Builder } from '../server/builder.ts'
import { Store } from '../server/store.ts'

export const goal = 'Let me filter to starred hikes and make it easy to get back to all hikes.'
const trail = readFileSync('examples/browser/index.html', 'utf8').replace(
  "document.querySelector('ul').prepend(item)",
  `const star = document.createElement('button')
  star.textContent = 'Star'
  star.setAttribute('aria-pressed', 'false')
  star.onclick = () => {
    star.setAttribute('aria-pressed', String(star.getAttribute('aria-pressed') !== 'true'))
    star.textContent = star.getAttribute('aria-pressed') === 'true' ? 'Unstar' : 'Star'
  }
  item.append(' ', star)
  document.querySelector('ul').prepend(item)`,
)
const filtered = trail
  .replace(
    '<ul>',
    `<p><button id="all">All</button> <button id="starred">Starred</button></p>
  <div id="empty" hidden>No starred hikes</div><ul>`,
  )
  .replace(
    '<script>',
    `<script>
  let filtering = false
  function render() {
    for (const row of document.querySelectorAll('li')) {
      row.hidden = filtering && !row.querySelector('[aria-pressed=true]')
    }
    document.querySelector('#empty').hidden = !filtering || !!document.querySelector('li:not([hidden])')
  }
  document.querySelector('#all').onclick = () => { filtering = false; render() }
  document.querySelector('#starred').onclick = () => { filtering = true; render() }`,
  )
  .replace(" ? 'Unstar' : 'Star'", " ? 'Unstar' : 'Star'\n    render()")
  .replace('event.target.reset()', 'event.target.reset(); render()')
export const brief = {
  scope: 'Filter hikes by star and return to All.',
  constraints: 'Preserve every entry and the existing logging form.',
  files: ['index.html'],
  risks: 'Unstarring the last hike leaves an empty state.',
  requirements: [
    { label: 'Starred shows only stars, then All restores both hikes intact', interactive: true },
  ],
}
export const steps = [
  { fill: 'form input', value: 'Reine' },
  { click: 'form button' },
  { click: 'li:has-text("Reine") button' },
  { click: '#starred' },
  { test: 1, count: 'li:visible', equals: 1 },
  { test: 1, text: 'Reine' },
  { test: 1, absent: 'Sample entry' },
  { click: 'li:has-text("Reine") button' },
  { test: 1, count: 'li:visible', equals: 0 },
  { test: 1, text: 'No starred hikes' },
  { click: '#all' },
  { test: 1, count: 'li:visible', equals: 2 },
  { test: 1, text: 'Sample entry' },
  { test: 1, text: 'Reine' },
]
export function fixture(defect?: 'deletion' | 'keyboard' | 'persistent') {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-studio-'))
  const repo = join(root, 'trail')
  mkdirSync(repo)
  writeFileSync(join(repo, 'index.html'), trail)
  writeFileSync(join(repo, 'private.txt'), 'hidden-context')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const builds: string[] = [],
    leads: string[] = [],
    reviews: string[] = []
  const builder: Builder = async (...args) => {
    builds.push(instructions(...args))
    let source = filtered
    if (defect === 'deletion' && builds.length === 1)
      source = source.replace(
        'row.hidden = filtering',
        'if(filtering && !row.querySelector("[aria-pressed=true]")) row.remove(); row.hidden = filtering',
      )
    if (defect === 'keyboard' && builds.length === 1)
      source = source.replace('star.textContent =', 'star.tabIndex = -1; star.textContent =')
    if (defect === 'persistent')
      source = trail.replace('<h1>', '<h1 hidden>') + '<!--' + builds.length + '-->'
    return { 'index.html': source }
  }
  builder.ask = async (prompt) => {
    if (prompt.startsWith('Atlas')) {
      leads.push(prompt)
      return JSON.stringify(brief)
    }
    if (prompt.startsWith('Scout')) {
      reviews.push(prompt)
      const broken = prompt.includes('star.tabIndex = -1')
      return JSON.stringify({
        verdict: broken ? 'changes' : 'pass',
        findings: broken
          ? [
              {
                file: 'index.html',
                note: 'Restore keyboard focus on stars by removing tabIndex -1.',
              },
            ]
          : [],
        unexamined: 'Screen reader behavior',
      })
    }
    if (prompt.includes('Before implementation')) return JSON.stringify(brief.requirements)
    return JSON.stringify(steps)
  }
  const store = new Store(root, builder)
  const p = store.add(repo)
  const start = () => store.start(p.id, goal, '', undefined, undefined, { mode: 'studio' })
  return { store, p, repo, root, builder, builds, leads, reviews, start }
}
