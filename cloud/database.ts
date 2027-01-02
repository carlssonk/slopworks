import type { D1Database } from '@cloudflare/workers-types'
import type { State, Project, Run } from '../src/model.ts'
import type { Hold } from './hold.ts'
import type { Job } from './protocol.ts'
import { restoreHistory } from '../server/history.ts'
export type Records = State & {
  jobs: Job[]
  hold?: Hold
  tests: { id: string; expires: number; error?: string; checks?: string[] }[]
}
// Read one indexed record on quiet minutes. A missing key on an older
// deployment falls back to the review state until its next state write.
export async function due(db: D1Database, now = Date.now()) {
  const row = await db
    .prepare("SELECT value FROM records WHERE key='wake'")
    .first<{ value: string }>()
  return !row || (row.value !== 'null' && Number(row.value) <= now)
}

// Only the records touched by a transition are written. A unique version is the
// concurrency guard for decisions, revisions and runner callbacks from other isolates.
export async function read(db: D1Database) {
  const [stamp, rows] = await db.batch<{ version: number; key: string; value: string }>([
    db.prepare('SELECT max(version) AS version FROM versions'),
    db.prepare(`SELECT key,value FROM records WHERE
      key IN ('timeout','job','moreJobs','deploy','tests','wake') OR
      key GLOB 'project:*' OR key GLOB 'run:*' OR key GLOB 'option:*' OR key GLOB 'plan:*'
      ORDER BY rowid DESC`),
  ])
  const previous = new Map(rows.results.map((r) => [r.key, r.value]))
  const items = <T>(prefix: string) =>
    rows.results.filter((r) => r.key.startsWith(prefix)).map((r) => JSON.parse(r.value) as T)
  const value = <T>(key: string, fallback: T) =>
    (JSON.parse(previous.get(key) ?? 'null') as T | null) ?? fallback
  const job = value<Job | undefined>('job', undefined)
  const state: Records = {
    cloud: true,
    projects: items<Project>('project:'),
    runs: items<Run>('run:'),
    timeout: Number(previous.get('timeout') ?? 5),
    jobs: [...(job ? [job] : []), ...value<Job[]>('moreJobs', [])],
    hold: value<Hold | undefined>('deploy', undefined),
    tests: value<Records['tests']>('tests', []),
  }
  const { archived, removed } = restoreHistory(state, (id) =>
    value<Run | undefined>('option:' + id, undefined),
  )
  state.jobs = state.jobs.filter(
    (job) =>
      !removed.has(job.run) &&
      (!!job.test ||
        state.runs.some(
          (run) =>
            run.id === job.run &&
            ((job.role === 'publish' && run.status === 'publishing') ||
              (job.role === 'build' && run.status === 'verifying' && run.imported)),
        )),
  )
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
    for (const p of state.projects) put('project:' + p.id, p)
    for (const r of state.runs) {
      put('run:' + r.id, r)
    }
    for (const id of archived)
      statements.push(
        db.prepare('UPDATE records SET key=? WHERE key=?').bind('archived:' + id, 'run:' + id),
      )
    // Old records stay readable, but a downgrade must not restart retired schedules.
    for (const [key, value] of previous)
      if (key.startsWith('plan:')) {
        const plan = JSON.parse(value) as { enabled?: boolean }
        if (plan.enabled !== false)
          put(key, { ...plan, enabled: false, pauseReason: 'Agent schedules have been retired.' })
      }
    put('tests', state.tests)
    put(
      'wake',
      state.runs.some((r) => r.status === 'queued' && r.imported)
        ? 0
        : state.jobs.length
          ? Math.min(...state.jobs.map((job) => job.deadline))
          : null,
    )
    put('timeout', state.timeout)
    // Keep the first job at its original key so deployments can upgrade in place.
    put('job', state.jobs[0] ?? null)
    put('moreJobs', state.jobs.slice(1))
    try {
      await db.batch(statements)
    } catch (error) {
      if (String(error).includes('UNIQUE constraint'))
        throw new Error('Review changed. Refresh and retry.')
      throw new Error('Could not save this decision.')
    }
  }
  return { state, save, version: stamp.results[0].version }
}
