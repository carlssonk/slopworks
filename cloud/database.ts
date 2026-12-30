import type { Planning } from './planning.ts'
import type { StoredTrigger, Probe } from './routine.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { busy, queued, type State, type Project, type Run, type Machine } from '../src/model.ts'
import type { Hold } from './hold.ts'
import type { Job } from './protocol.ts'
import { restoreHistory } from '../server/history.ts'
export type Records = Omit<State, 'machines'> & {
  planning?: Planning[]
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
  // Transaction-local cleanup, never persisted or returned to the browser.
  discard?: Job[]
  originals?: Run[]
  claudeTrigger?: StoredTrigger
  claudeProbe?: Probe
  machines: (Machine & { digest: string })[]
  pair?: { digest: string; expires: number }
  // Written only by a deployment, never by save().
  hold?: Hold
}

// Read one indexed record on quiet minutes. A missing key on an older
// deployment falls back to the full scheduler until its next state write.
export async function due(db: D1Database, now = Date.now()) {
  const row = await db
    .prepare("SELECT value FROM records WHERE key='wake'")
    .first<{ value: string }>()
  return !row || (row.value !== 'null' && Number(row.value) <= now)
}

function nextWake(state: Records, waiting: boolean) {
  if (
    waiting ||
    state.jobs.length ||
    state.visualTasks.length ||
    state.autonomy?.sessions.some((s) => !s.ended) ||
    state.runs.some((r) => r.status === 'review' && r.refreshPending)
  )
    return 0
  let next = Math.min(state.claudeProbe?.digest ? state.claudeProbe.deadline : Infinity)
  for (const item of state.planning ?? []) next = Math.min(next, item.expires)
  for (const p of state.autonomy?.plans ?? [])
    if (p.enabled && !p.stopped && p.next !== undefined) next = Math.min(next, p.next)
  return Number.isFinite(next) ? next : null
}

// Only the records touched by a transition are written. A unique version is the
// concurrency guard for decisions, redirects and runner callbacks from other isolates.
export async function read(db: D1Database, polling = false) {
  const [stamp, rows] = await db.batch<{ version: number; key: string; value: string }>([
    db.prepare('SELECT max(version) AS version FROM versions'),
    // Idle runners poll frequently. Avoid reading every historical diff.
    db.prepare(
      polling
        ? "SELECT key,value FROM records WHERE key IN ('machines','job','moreJobs','timeout','target','pair','queued','visualTasks','reviewer')"
        : "SELECT key,value FROM records WHERE key NOT LIKE 'archived:%' ORDER BY rowid DESC",
    ),
  ])
  const previous = new Map(rows.results.map((r) => [r.key, r.value]))
  const items = <T>(prefix: string) =>
    rows.results.filter((r) => r.key.startsWith(prefix)).map((r) => JSON.parse(r.value) as T)
  const state: Records = {
    cloud: true,
    planning: polling ? undefined : items<Planning>('planning:'),
    autonomy: polling ? undefined : { plans: items('plan:'), sessions: items('session:') },
    memory: Object.fromEntries(
      rows.results
        .filter((r) => r.key.startsWith('memory:'))
        .map((r) => [r.key.slice(7), JSON.parse(r.value)]),
    ),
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
    pair: JSON.parse(previous.get('pair') ?? 'null') ?? undefined,
    hold: JSON.parse(previous.get('deploy') ?? 'null') ?? undefined,
    get parallel() {
      // Follow changes to the paired runner's advertised slots, including reconnects.
      return this.target?.machine === 'routine'
        ? 2
        : (this.machines.find((m) => m.id === this.target?.machine)?.slots ?? 1)
    },
  }
  state.originals = state.runs.filter((run) => run.screenshots && busy(run))
  const { archived, removed } = polling
    ? { archived: [], removed: new Set<string>() }
    : restoreHistory(state, (id) => JSON.parse(previous.get('option:' + id) ?? 'null'))
  if (removed.size) {
    state.jobs = state.jobs.filter((job) => !removed.has(job.run))
    state.visualTasks = state.visualTasks.filter((task) => !removed.has(task.run))
  }
  async function save() {
    const version = stamp.results[0].version
    // A stale writer must collide with the *current* key even after its
    // original version has been pruned. D1 rolls back the batch on conflict.
    const statements = [
      db
        .prepare(
          'INSERT INTO versions SELECT CASE WHEN max(version) = ? THEN ? ELSE max(version) END FROM versions',
        )
        .bind(version, version + 1),
      // Gradually compact existing installations without a large migration.
      db
        .prepare(
          'DELETE FROM versions WHERE version IN (SELECT version FROM versions WHERE version <= ? ORDER BY version LIMIT 128)',
        )
        .bind(version),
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
    for (const [id, book] of Object.entries(state.memory ?? {})) put('memory:' + id, book)
    for (const p of state.projects) put('project:' + p.id, p)
    for (const r of state.runs) {
      if (!busy(r)) delete r.buildProfile
      put('run:' + r.id, r)
    }
    for (const id of archived)
      statements.push(
        db.prepare('UPDATE records SET key=? WHERE key=?').bind('archived:' + id, 'run:' + id),
      )
    if (!polling) {
      for (const item of state.planning ?? []) put('planning:' + item.run.id, item)
      for (const key of previous.keys())
        if (
          key.startsWith('planning:') &&
          !state.planning?.some((item) => 'planning:' + item.run.id === key)
        )
          statements.push(db.prepare('DELETE FROM records WHERE key=?').bind(key))
      for (const plan of state.autonomy?.plans ?? []) put('plan:' + plan.id, plan)
      for (const session of state.autonomy?.sessions ?? []) put('session:' + session.id, session)
      put('autoVisualRepair', !!state.autoVisualRepair)
      const waiting =
        state.runs.some((r) => queued(r) && !r.waitFor) ||
        !!state.autonomy?.sessions.some((s) => s.discovery && queued(s.discovery))
      put('queued', waiting)
      put('wake', nextWake(state, waiting))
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
    put('target', state.target ?? null)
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
