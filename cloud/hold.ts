import type { D1Database } from '@cloudflare/workers-types'

// A deployment pauses new jobs by writing this record straight to D1. Running
// jobs continue. The pause expires by itself if the deployment is interrupted.
export type Hold = { id: string; until: number; ready?: boolean }
export type Activity = { holder: string | null; jobs: number; reviews: number; tests: number }

export const held = (hold?: Hold, now = Date.now()) => !!hold && hold.until > now

function checked(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid deployment ID.')
  return id
}

// Advance the version after changing the record. A request that read the old
// state then loses its version check instead of starting a job unnoticed.
export const fence = 'INSERT INTO versions SELECT max(version)+1 FROM versions'

// Only take over a pause that expired or that this deployment already owns.
export function holdQuery({ id, until, ready = false }: Hold, now = Date.now()) {
  const value = JSON.stringify({ id: checked(id), until: Math.round(until), ready })
  return (
    `INSERT INTO records VALUES ('deploy','${value}') ` +
    'ON CONFLICT(key) DO UPDATE SET value=excluded.value ' +
    `WHERE json_extract(records.value,'$.id')='${id}' ` +
    `OR json_extract(records.value,'$.until')<=${Math.round(now)}`
  )
}
export const releaseQuery = (id: string) =>
  `DELETE FROM records WHERE key='deploy' AND json_extract(value,'$.id')='${checked(id)}'`

const length = (key: string) =>
  `coalesce((SELECT json_array_length(value) FROM records WHERE key='${key}'),0)`
export const activityQuery = (now = Date.now()) =>
  "SELECT (SELECT json_extract(value,'$.id') FROM records WHERE key='deploy') AS holder," +
  "(SELECT count(*) FROM records WHERE key='job' AND value<>'null')+" +
  length('moreJobs') +
  ' AS jobs,' +
  length('visualTasks') +
  ' AS reviews,' +
  "(SELECT count(*) FROM records WHERE key='claudeProbe' AND json_extract(value,'$.digest') IS NOT NULL " +
  `AND json_extract(value,'$.deadline')>${Math.round(now)}) AS tests`

// The new Worker ends the pause. This confirms that its scheduled handler runs
// and can write to D1. Wait for `ready`, set once its container image is live.
export async function acknowledge(db: D1Database, id: string) {
  const { meta } = await db.prepare(releaseQuery(id) + " AND json_extract(value,'$.ready')=1").run()
  if (meta.changes) await db.prepare(fence).run()
}
