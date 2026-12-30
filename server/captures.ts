import { lstatSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import type { Run, Scene } from '../src/model.ts'
import { hasMedia } from '../src/verification.ts'
import { capturePair, type CapturePair } from './repository.ts'

// Images are transient. Only the metadata and the verified candidate belong in run history.
const pending = new WeakMap<Run, CapturePair>()
export function rememberCapture(run: Run, raw: unknown) {
  pending.delete(run)
  if (run.parent || run.repairReason || run.repositories || !run.native) return
  const parsed = capturePair.safeParse(raw)
  if (parsed.success) pending.set(run, parsed.data)
}

export function readCapture(root: string) {
  const paths = ['before', 'after'].map((side) => join(root, '.git', 'slopworks-' + side + '.png'))
  try {
    if (
      !paths.every((path) => {
        const stat = lstatSync(path)
        return stat.isFile() && stat.size <= 3 * 1024 * 1024
      })
    )
      return
    return { before: readFileSync(paths[0], 'base64'), after: readFileSync(paths[1], 'base64') }
  } catch {
    return
  }
}

async function normalize(pair: CapturePair, signal: AbortSignal) {
  const input = [pair.before, pair.after].map((value) => Buffer.from(value, 'base64'))
  for (const image of input) {
    if (
      image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      image.toString('ascii', 12, 16) !== 'IHDR' ||
      image.readUInt32BE(16) > 4096 ||
      image.readUInt32BE(20) > 4096
    )
      throw Error('Invalid PNG.')
  }
  if (!input[0].subarray(16, 24).equals(input[1].subarray(16, 24)))
    throw Error('Different dimensions.')
  const browser = await chromium.launch({ timeout: 8000 })
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage()
    // Decode and re-encode on a blank page. Strip metadata and compare pixels,
    // so two copies of the same view cannot pass by changing a timestamp.
    const normalized = await page.evaluate(
      async (images) => {
        const result: string[] = []
        for (const src of images) {
          const img = new Image()
          img.src = 'data:image/png;base64,' + src
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          canvas.getContext('2d')!.drawImage(img, 0, 0)
          const png = canvas.toDataURL('image/png').split(',')[1]
          if (!png || png.length > 12 * 1024 * 1024) throw Error('Capture too large.')
          result.push(png)
        }
        return result
      },
      [pair.before, pair.after],
    )
    if (normalized[0] === normalized[1]) throw Error('Identical captures.')
    const scene: Scene = {
      id: 'capture',
      label: 'Agent capture',
      width: input[0].readUInt32BE(16),
      height: input[0].readUInt32BE(20),
      video: false,
    }
    return { scene, normalized }
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close().catch(() => {})
  }
}

function saveScene(dir: string, run: Run, scene: Scene) {
  writeFileSync(
    join(dir, 'scenes.tmp'),
    JSON.stringify({ base: run.base, candidate: run.candidate, scenes: [scene] }),
  )
  renameSync(join(dir, 'scenes.tmp'), join(dir, 'scenes.json'))
}

// Recording an executable demo changes the proof, not either Git commit.
// Keep the original matched views when the pair is identical.
export async function retainCapture(
  run: Run,
  parent: Run | undefined,
  dir: string,
  artifact: (name: string) => Promise<string>,
  signal: AbortSignal,
) {
  const scene = parent?.agentCapture
  if (
    !parent ||
    !run.rerecord ||
    !scene ||
    !['capture', 'agent'].includes(scene.id) ||
    run.base !== parent.base ||
    run.candidate !== parent.candidate
  )
    return
  try {
    for (const side of ['before', 'after']) {
      const name = 'scene-' + scene.id + '-' + side + '.png'
      const path = await artifact(name)
      signal.throwIfAborted()
      if (!lstatSync(path).isFile()) throw Error('Missing capture')
      if (path !== join(dir, name)) writeFileSync(join(dir, name), readFileSync(path))
    }
    saveScene(dir, run, scene)
    run.checks?.push('Kept the original matched views of these two commits.')
    return scene
  } catch {
    signal.throwIfAborted()
    run.checks?.push('The original supplemental views are unavailable. Review the new demo.')
  }
}

export async function publishCapture(
  run: Run,
  dir: string,
  parent: AbortSignal,
  upload?: (name: string, bytes: Buffer) => Promise<unknown>,
) {
  const pair = pending.get(run)
  pending.delete(run)
  if (!pair || !run.checks?.length || !run.candidate || !hasMedia(run)) return
  const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)])
  try {
    const { scene, normalized } = await normalize(pair, signal)
    for (const [index, side] of ['before', 'after'].entries()) {
      signal.throwIfAborted()
      const name = 'scene-capture-' + side + '.png'
      const bytes = Buffer.from(normalized[index], 'base64')
      if (upload) await upload(name, bytes)
      else writeFileSync(join(dir, name), bytes)
    }
    if (!upload) saveScene(dir, run, scene)
    run.checks.push(
      'Agent supplied two different screenshots. Confirm they show the same state and the requested change.',
    )
    return scene
  } catch {
    parent.throwIfAborted()
    run.checks.push(
      'The agent screenshots were unavailable, identical or incompatible. Review the independent app captures.',
    )
  }
}
