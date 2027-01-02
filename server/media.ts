import type { Context } from 'hono'
import { viewsFor, type Run } from '../src/model.ts'
import { hasMedia, hasVideo } from '../src/verification.ts'

// Common static assets. Each host adds its own permitted media formats.
export const assetTypes = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

export function captures(name: string, video: boolean) {
  return ['before', 'after'].flatMap((side) =>
    (video ? ['png', 'webm'] : ['png']).map((ext) => `${name}-${side}.${ext}`),
  )
}

export function reviewFiles(run: Run) {
  return hasMedia(run)
    ? viewsFor(run.recording?.kind).flatMap((view) => captures(view, hasVideo(run)))
    : []
}

// Local files and R2 both serve a single inclusive byte range for video seeking.
export async function mediaResponse(
  c: Context,
  file: string,
  size: number,
  read: (start: number, end: number) => ReadableStream | Promise<ReadableStream | undefined>,
) {
  const range = c.req.header('range')
  let start = 0,
    end = size - 1
  if (range !== undefined) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (parts) {
      start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
      if (parts[1] && parts[2]) end = Math.min(end, Number(parts[2]))
    }
    if (!parts || start > end) return c.body(null, 416, { 'Content-Range': 'bytes */' + size })
    c.header('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  const body = await read(start, end)
  if (!body) return c.notFound()
  c.header('Content-Type', file.endsWith('.webm') ? 'video/webm' : 'image/png')
  c.header('Accept-Ranges', 'bytes')
  c.header('Content-Length', String(end - start + 1))
  return c.body(body, range ? 206 : 200)
}
