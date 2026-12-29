import { mkdtempSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'
import { instructions, type Builder } from '../server/builder.ts'
import type { Settings } from '../server/autonomy.ts'
import { controls, broken, renderer, weatherProject } from './weather-fixture.ts'

export const goal = 'Find small usability issues in the controls. Keep the existing visual style.'
export const fix = {
  goal: 'Make the Rain control change the scene and restore rain on reload.',
  file: 'weather.js',
  quote: "mode === 'rainy'",
  evidence:
    'The control saves rain, but the renderer checks for rainy. Clicking Rain leaves the sky clear.',
  benefit: 'The scene and its caption reflect the saved setting.',
  test: 'Rain changes the scene and remains enabled on reload.',
  interactive: true,
  impact: 3,
  confidence: 3,
  risk: 1,
  effort: 1,
}
export const suggestion = {
  ...fix,
  goal: 'Describe changing weather for screen reader users.',
  quote: "document.querySelector('#sky')",
  evidence: 'The current conditions change without a live region.',
  benefit: 'Updates could be easier to hear.',
  test: 'A change is announced once.',
  confidence: 2,
}
export function seed(root: string) {
  const repo = weatherProject(root)
  writeFileSync(join(repo, 'index.html'), controls)
  writeFileSync(join(repo, 'weather.js'), broken)
  git(repo, 'add', '.')
  git(
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-m',
    'Add weather controls',
  )
  return repo
}
export function fixture(opts: { now?: () => number; delay?: number } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-autonomy-'))
  const repo = seed(root)
  const prompts: string[] = []
  const builder: Builder = async (...args) => {
    prompts.push(instructions(...args))
    await wait(opts.delay ?? 0, undefined, { signal: args[3] })
    return { 'weather.js': renderer }
  }
  builder.ask = async (prompt, signal) => {
    prompts.push(prompt)
    await wait(opts.delay ?? 0, undefined, { signal })
    if (prompt.startsWith('Discover')) {
      const input = JSON.parse(prompt.split('\n').at(-1)!)
      return JSON.stringify(
        input.files['weather.js']?.includes(fix.quote) &&
          input.files['index.html']?.includes("?'clear':'rain'")
          ? [suggestion, fix]
          : [],
      )
    }
    return JSON.stringify([
      { click: '#rain' },
      { test: 1, text: 'Rain enabled' },
      { test: 1, visible: '#scene.rain' },
      { reload: true },
      { test: 1, text: 'Rain enabled' },
      { test: 1, visible: '#scene.rain' },
    ])
  }
  const store = new Store(root, builder, opts.now)
  const p = store.add(repo)
  const another = () => {
    const sub = join(root, 'second')
    mkdirSync(sub)
    return store.add(seed(sub))
  }
  const settings = (overrides: Partial<Settings> = {}): Settings => ({
    id: crypto.randomUUID(),
    goal,
    avoid: 'Preserve layout.',
    connection: 'External agent',
    projects: store.state.projects.map((p) => ({
      id: p.id,
      version: p.version ?? p.id,
      files: p.editable,
    })),
    inputs: [],
    minutes: 5,
    calls: 5,
    retries: 1,
    objectives: 1,
    pending: 1,
    when: 'now',
    zone: 'Europe/Stockholm',
    at: '',
    ...overrides,
  })
  const create = (overrides?: Partial<Settings>) => {
    const plan = settings(overrides)
    store.autonomy.control({ action: 'create', settings: plan })
    return plan
  }
  return { store, p, root, repo, builder, prompts, another, settings, create }
}
