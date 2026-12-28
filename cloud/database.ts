import type { StoredTrigger, Probe } from './routine.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { queued, type State, type Project, type Run, type Machine } from '../src/model.ts'
import type { Job } from './protocol.ts'

export type Records = Omit<State, 'machines'> & {
  visualTasks: {
    id: string
    run: string
    machine: string
    code: string
    deadline: number
    digest?: string
    claimed?: boolean
  }[]
  jobs: Job[]
  claudeTrigger?: StoredTrigger
  claudeProbe?: Probe
  machines: (Machine & { digest: string })[]
  suggestion?: {
    id: string
    machine: string
    agent: string
    deadline: number
    status: 'waiting' | 'generating' | 'done' | 'failed'
    checks?: Pick<Project, 'runner' | 'visible'>
  }
  pair?: { digest: string; expires: number }
}

// Only the records touched by a transition are written. A unique version is the
// concurrency guard for decisions, redirects and runner callbacks from other isolates.
export async function read(db: D1Database, polling = false) {
  const [stamp, rows] = await db.batch<{ version: number; key: string; value: string }>([
    db.prepare('SELECT max(version) AS version FROM versions'),
    // Idle runners poll frequently. Avoid reading every historical diff.
    db.prepare(
      polling
        ? "SELECT key,value FROM records WHERE key IN ('machines','job','moreJobs','timeout','parallel','target','pair','suggestion','queued','visualTasks','reviewer')"
        : 'SELECT key,value FROM records ORDER BY rowid DESC',
    ),
  ])
  const previous = new Map(rows.results.map((r) => [r.key, r.value]))
  const items = <T>(prefix: string) =>
    rows.results.filter((r) => r.key.startsWith(prefix)).map((r) => JSON.parse(r.value) as T)
  const state: Records = {
    cloud: true,
    team: JSON.parse(previous.get('team') ?? 'null') ?? undefined,
    autoVisualRepair: previous.get('autoVisualRepair') === 'true',
    visualTasks: JSON.parse(previous.get('visualTasks') ?? '[]'),
    reviewer: JSON.parse(previous.get('reviewer') ?? 'null') ?? undefined,
    claudeTrigger: JSON.parse(previous.get('claudeTrigger') ?? 'null') ?? undefined,
    claudeProbe: JSON.parse(previous.get('claudeProbe') ?? 'null') ?? undefined,
    preferences: Object.fromEntries(
      rows.results
        .filter((r) => r.key.startsWith('preferences:'))
        .map((r) => [r.key.slice('preferences:'.length), JSON.parse(r.value)]),
    ),
    projects: items<Project>('project:'),
    runs: items<Run>('run:'),
    timeout: Number(previous.get('timeout') ?? 5),
    jobs: [
      JSON.parse(previous.get('job') ?? 'null'),
      ...JSON.parse(previous.get('moreJobs') ?? '[]'),
    ].filter(Boolean),
    target: JSON.parse(previous.get('target') ?? 'null') ?? undefined,
    machines: JSON.parse(previous.get('machines') ?? '[]'),
    suggestion: JSON.parse(previous.get('suggestion') ?? 'null') ?? undefined,
    pair: JSON.parse(previous.get('pair') ?? 'null') ?? undefined,
    parallel: Number(previous.get('parallel') ?? 1),
  }
  async function save() {
    const statements = [
      db.prepare('INSERT INTO versions VALUES (?)').bind(stamp.results[0].version + 1),
    ]
    function put(key: string, value: unknown) {
      const encoded = JSON.stringify(value)
      if (encoded !== previous.get(key))
        statements.push(
          db
            .prepare(
              'INSERT INTO records VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            )
            .bind(key, encoded),
        )
    }
    for (const [id, book] of Object.entries(state.preferences ?? {})) put('preferences:' + id, book)
    for (const p of state.projects) put('project:' + p.id, p)
    for (const r of state.runs) put('run:' + r.id, r)
    if (!polling) {
      put('team', state.team ?? null)
      put('autoVisualRepair', !!state.autoVisualRepair)
      put('queued', state.runs.some(queued))
      put('claudeTrigger', state.claudeTrigger ?? null)
      put('claudeProbe', state.claudeProbe ?? null)
    }
    put('visualTasks', state.visualTasks)
    put('reviewer', state.reviewer ?? null)
    put('timeout', state.timeout)
    // Keep the first job at its original key so deployments can upgrade in place.
    put('job', state.jobs[0] ?? null)
    put('moreJobs', state.jobs.slice(1))
    put('machines', state.machines)
    put('pair', state.pair ?? null)
    put('suggestion', state.suggestion ?? null)
    put('target', state.target ?? null)
    put('parallel', state.parallel)
    try {
      await db.batch(statements)
    } catch (error) {
      if (String(error).includes('UNIQUE constraint'))
        throw new Error('Review changed. Refresh and retry.')
      throw new Error('Could not save this decision.')
    }
  }
  return {
    state,
    save,
    hasQueue: previous.get('queued') === 'true',
    version: stamp.results[0].version,
  }
}
