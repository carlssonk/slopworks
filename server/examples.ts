import { cpSync, realpathSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, git } from './git.ts'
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

export async function example(store: Store, kind: keyof typeof examples) {
  const { goal, file, addition, criteria } = examples[kind]
  const root = join(store.dir, kind)
  cpSync(join('examples', kind), root, { recursive: true, errorOnExist: true, force: false })
  git(root, 'init', '-b', 'main')
  git(root, 'add', '.')
  git(
    root,
    '-c',
    'user.name=Slopworks',
    '-c',
    'user.email=local@slopworks.invalid',
    'commit',
    '-m',
    'Initial ' + kind + ' example',
  )
  const { profile, base } = inspect(realpathSync(root))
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
  const run = store.start(project.id, goal, criteria, undefined, undefined, { sample: true })
  await store.execute(run, { [file]: readFileSync(join(root, file), 'utf8') + addition })
  if (run.status !== 'review') throw new Error(run.error ?? 'Example verification failed')
  return run
}
