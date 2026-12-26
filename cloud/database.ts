import type { D1Database } from '@cloudflare/workers-types'
import type { State, Project, Run } from '../src/model.ts'
import type { Job } from './protocol.ts'

export type Records = State & { job?: Job }

// Only the records touched by a transition are written. A unique version is the
// concurrency guard for decisions, redirects and runner callbacks from other isolates.
export async function read(db: D1Database) {
  const [stamp, rows] = await db.batch<{ version: number; key: string; value: string }>([
    db.prepare('SELECT max(version) AS version FROM versions'),
    db.prepare('SELECT key,value FROM records ORDER BY rowid DESC'),
  ])
  const previous = new Map(rows.results.map((r) => [r.key, r.value]))
  const items = <T>(prefix: string) =>
    rows.results.filter((r) => r.key.startsWith(prefix)).map((r) => JSON.parse(r.value) as T)
  const state: Records = {
    cloud: true,
    projects: items<Project>('project:'),
    runs: items<Run>('run:'),
    timeout: Number(previous.get('timeout') ?? 5),
    job: JSON.parse(previous.get('job') ?? 'null') ?? undefined,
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
    for (const p of state.projects) put('project:' + p.id, p)
    for (const r of state.runs) put('run:' + r.id, r)
    put('timeout', state.timeout)
    put('job', state.job ?? null)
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
