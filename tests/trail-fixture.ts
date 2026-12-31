import { mkdtempSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../server/git.ts'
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
export function fixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-trail-'))
  const repo = join(root, 'trail')
  mkdirSync(repo)
  writeFileSync(join(repo, 'index.html'), trail)
  writeFileSync(join(repo, 'private.txt'), 'hidden-context')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  const store = new Store(root)
  const p = store.add(repo)
  p.runner = {
    kind: 'browser',
    steps: [
      { fill: 'form input', value: 'Sample entry' },
      { click: 'form button' },
      { text: 'Sample entry' },
    ],
  }
  p.visible = ['h1']

  function draft(goal: string): import('../src/model.ts').Run {
    return {
      project: p.id,
      id: crypto.randomUUID(),
      goal,
      criteria: '',
      time: Date.now(),
      provider: 'Git',
      status: 'verifying',
      revision: 1,
      base: git(repo, 'rev-parse', 'HEAD'),
      branch: 'main',
      repository: p.repository,
    }
  }
  return { store, p, repo, root, draft }
}
