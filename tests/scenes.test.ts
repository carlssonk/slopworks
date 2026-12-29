import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { api } from '../server/api.ts'
import type { Store } from '../server/store.ts'
import type { Run } from '../src/model.ts'
import { readScenes } from '../server/scenes.ts'

test('supplemental comparisons require matched commits, paired files and safe paths', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'scenes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = { id: 'review', base: 'base', candidate: 'candidate', checks: ['Built'] } as Run
  const root = join(dir, run.id)
  mkdirSync(root)
  const scene = { id: 'outside', label: 'Outside', width: 1280, height: 720, video: true }
  const write = (id: string) =>
    writeFileSync(
      join(root, 'scenes.json'),
      JSON.stringify({ base: run.base, candidate: run.candidate, scenes: [{ ...scene, id }] }),
    )
  write(scene.id)
  for (const name of ['before.png', 'after.png', 'before.webm'])
    writeFileSync(join(root, 'scene-outside-' + name), 'pair')
  assert.deepEqual(readScenes(dir, run), [])
  const last = join(root, 'scene-outside-after.webm')
  symlinkSync(join(root, 'scene-outside-before.webm'), last)
  assert.deepEqual(readScenes(dir, run), [])
  rmSync(last)
  writeFileSync(last, 'after')
  assert.deepEqual(readScenes(dir, run), [scene])
  assert.deepEqual(readScenes(dir, { ...run, base: 'other' }), [])
  assert.deepEqual(readScenes(dir, { ...run, candidate: 'other' }), [])
  const app = api({ dir, evidence: () => run } as unknown as Store, 4317)
  const get = (file: string) =>
    app.request('/api/media/review/' + file, {
      headers: { Host: 'localhost:4317', Range: 'bytes=1-3' },
    })
  const res = await get('scene-outside-after.webm')
  assert.equal(res.status, 206)
  assert.equal(await res.text(), 'fte')
  assert.equal((await get('scenes.json')).status, 404)
  write('../outside')
  assert.deepEqual(readScenes(dir, run), [])
  assert.equal((await get('scene-outside-after.webm')).status, 404)
})
