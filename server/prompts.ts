import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Run } from '../src/model.ts'
import type { SentPrompt } from '../src/Prompts.tsx'

// The exact text given to a provider for each run, so the owner can check what
// Slopworks added. It can contain private evidence, so it stays in a local file
// and is only read when the owner opens it.
const current = new AsyncLocalStorage<(sent: Omit<SentPrompt, 'label'>) => () => void>()
const phases: Partial<Record<NonNullable<Run['phase']>, string>> = {
  investigate: 'Investigation',
  criteria: 'Acceptance criteria',
  plan: 'Demo plan',
  repair: 'Repair',
  challenge: 'Independent challenge',
}
const file = (dir: string, run: string) => join(dir, 'prompts', run + '.json')

export function sentPrompts(dir: string, run: Run): SentPrompt[] {
  const path = file(dir, run.id)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
}

export function recordPrompts<T>(
  dir: string,
  run: Run,
  work: () => Promise<T>,
  label = () => (run.phase && phases[run.phase]) || 'Build',
) {
  const path = file(dir, run.id)
  const save = (all: SentPrompt[]) => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path + '.tmp', JSON.stringify(all), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }
  return current.run((sent) => {
    const all = sentPrompts(dir, run)
    all.push({ label: label(), ...sent })
    save(all)
    return () => save(all.slice(0, -1))
  }, work)
}

// Returns a function that removes the entry again if it never reached the agent.
export function promptSent(sent: Omit<SentPrompt, 'label'>) {
  return current.getStore()?.(sent)
}
