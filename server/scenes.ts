import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Run, Scene } from '../src/model.ts'
import { hasMedia } from '../src/verification.ts'

const scene = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,48}$/),
  label: z.string().trim().min(1).max(64),
  width: z.number().int().positive().max(8192),
  height: z.number().int().positive().max(8192),
  video: z.boolean(),
})
const manifest = z.object({
  base: z.string(),
  candidate: z.string(),
  scenes: z.array(scene).min(1).max(16),
})

// Supplemental captures belong to one exact revision pair. A partial import must
// never hide the runner's original evidence or break the review feed.
export function readScenes(root: string, run: Run): Scene[] {
  if (!run.checks?.length || !run.candidate || !hasMedia(run)) return []
  const dir = join(root, run.id)
  try {
    const path = join(dir, 'scenes.json')
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info?.isFile() || info.size > 16384 || !lstatSync(dir).isDirectory()) return []
    const data = manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
    if (data.base !== run.base || data.candidate !== run.candidate) return []
    if (new Set(data.scenes.map((s) => s.id)).size !== data.scenes.length) return []
    return data.scenes.filter((s) =>
      ['before', 'after'].every((side) =>
        (s.video ? ['png', 'webm'] : ['png']).every((ext) => {
          const file = lstatSync(join(dir, `scene-${s.id}-${side}.${ext}`), {
            throwIfNoEntry: false,
          })
          return file?.isFile() && file.size > 0
        }),
      ),
    )
  } catch {
    return []
  }
}
