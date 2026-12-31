import { cpSync, realpathSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, git } from './git.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { busy, type Project } from '../src/model.ts'
import type { Store } from './store.ts'

export const examples = {
  cli: {
    goal: 'Show the combined length of the walking routes',
    file: 'report.mjs',
    addition:
      "\nconst total = trails.reduce((sum, [, km]) => sum + km, 0)\nconsole.log('\\nTotal distance'.padEnd(23), total.toFixed(1), 'km')\n",
    criteria: '17.3 km',
  },
  browser: {
    goal: 'Highlight newly logged hikes',
    file: 'index.html',
    addition:
      '\n<style>li:first-child{background:#d6edca;border-radius:14px;padding:20px;border:0}li:first-child::before{content:"✓";margin-right:12px}</style>\n',
    criteria: 'Sample entry',
  },
  game: {
    goal: 'Light up the beacon once both players confirm the signal',
    file: 'style.css',
    addition:
      '\n#board.online .beacon{background:#59edb7;color:#102624;box-shadow:0 0 42px #47fff8}\n',
    criteria: 'Beacon online',
  },
}

// Only the bundled fixtures create content. These helpers are never exposed
// as review routes, and only operate on freshly initialized demo repositories.
function commit(root: string, title: string) {
  git(root, 'add', '.')
  git(
    root,
    '-c',
    'user.name=Slopworks',
    '-c',
    'user.email=local@slopworks.invalid',
    'commit',
    '-m',
    title,
  )
}
function initialize(root: string) {
  git(root, 'init', '-b', 'main')
  commit(root, 'Original example')
}
export function fixtureBranch(root: string, file: string, content: string, goal: string) {
  const branch = 'example/' + crypto.randomUUID()
  git(root, 'checkout', '-b', branch)
  writeFileSync(join(root, file), content)
  commit(root, goal)
  git(root, 'checkout', 'main')
  return branch
}
export async function reviewExample(
  store: Store,
  p: Project,
  goal: string,
  criteria: string,
  file: string,
  content: string,
) {
  const head = fixtureBranch(p.path, file, content, goal)
  const run = store.submit({ project: p.id, head, goal, criteria })
  run.provider = 'Sample'
  while (busy(run)) await sleep(50)
  if (run.status !== 'review') throw Error(run.error ?? 'Example review interrupted.')
  return run
}
export async function sample(store: Store) {
  const path = join(store.dir, 'fjord')
  if (store.state.projects.length || existsSync(path)) return
  mkdirSync(path)
  cpSync('sample/site', join(path, 'site'), { recursive: true })
  initialize(path)
  const project = store.add(realpathSync(path))
  await reviewExample(
    store,
    project,
    'Redesign the Lofoten landing page',
    'Lofoten Islands',
    'site/style.css',
    readFileSync('sample/editorial.css', 'utf8'),
  )
}

export async function example(store: Store, kind: keyof typeof examples) {
  const { goal, file, addition, criteria } = examples[kind]
  const root = join(store.dir, kind)
  // Reserve a fresh directory before copying files or initializing Git.
  mkdirSync(root)
  cpSync(join('examples', kind), root, { recursive: true })
  initialize(root)
  const { profile, base } = inspect(realpathSync(root))
  profile.repository = false
  profile.editable = [file]
  if (kind === 'cli') {
    profile.name = 'Trail report'
    profile.runner = {
      kind,
      command: ['node', 'report.mjs', '--region', 'Lofoten'],
      check: ['node', '--check', 'report.mjs'],
    }
  } else if (kind === 'browser') {
    profile.visible = ['form', 'li']
    profile.runner = {
      kind,
      steps: [
        { fill: 'form input', value: 'Sample entry' },
        { click: 'form button' },
        { text: 'Sample entry' },
      ],
    }
  } else if (kind === 'game') {
    profile.editable = ['style.css']
    profile.visible = ['h1', '#signal', '#board']
    profile.runner = {
      kind,
      seed: 517,
      steps: [
        { role: 'host', text: 'Crew linked' },
        { role: 'host', click: '#signal' },
        { role: 'guest', text: 'Signal received' },
        { role: 'guest', click: '#signal' },
        { role: 'host', text: 'Beacon online' },
        { role: 'guest', text: 'Beacon online' },
      ],
    }
  }
  const project = store.add(realpathSync(root), profile, base)
  return reviewExample(
    store,
    project,
    goal,
    criteria,
    file,
    readFileSync(join(root, file), 'utf8') + addition,
  )
}
