import { hasVideo } from '../../src/verification.ts'
import type { DemoTimings } from '../verify.ts'
import { chromium, type Page, type Browser } from 'playwright'
import { randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { views, viewsFor, type Run } from '../../src/model.ts'
import { sheetSchema } from '../visual.ts'

// Build the contact sheet from verified media and labeled supplemental scenes in a fresh browser
// with no access to the project page, network or builder context.
export async function visualSheet(
  dir: string,
  run: Run,
  signal: AbortSignal,
  timings?: DemoTimings,
  stillsOnly = false,
) {
  signal.throwIfAborted()
  const browser = await chromium.launch({ timeout: 8000 })
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage()
    page.setDefaultTimeout(4000)
    const code = String(randomInt(10000, 100000))
    const devices = viewsFor(run.recording?.kind)
    const game = run.recording?.kind === 'game'
    const panels = []
    for (const [index, view] of devices.entries()) {
      for (const [i, side] of ['before', 'after'].entries()) {
        const src =
          'data:image/png;base64,' +
          readFileSync(join(dir, view + '-' + side + '.png')).toString('base64')
        const label = view + ' · ' + side.toUpperCase()
        panels.push(
          game
            ? { src, label, x: i * 800, y: 52 + index * 400, w: 800, h: 400 }
            : index === 0
              ? { src, label, x: 0, y: 52 + i * 420, w: 852, h: 420 }
              : { src, label, x: 852 + i * 374, y: 52, w: 374, h: 840 },
        )
      }
      if (!hasVideo(run) || stillsOnly) continue
      const url = pathToFileURL(join(dir, view + '-after.webm')).href
      await page.setViewportSize(views[view])
      await page.goto(url)
      const player = page.locator('video')
      await player.evaluate((v: HTMLVideoElement) => {
        v.pause()
        v.controls = false
        v.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;'
      })
      await page.waitForFunction(() => Number.isFinite(document.querySelector('video')!.duration))
      for (const [i, fraction] of [0.18, 0.5, 0.78, 0.97].entries()) {
        const offset = timings?.get(view)?.[i]
        const seconds = await player.evaluate(
          (v: HTMLVideoElement, { fraction, offset }) => {
            if (!Number.isFinite(v.duration) || v.duration <= 0) throw new Error('Missing duration')
            return (v.currentTime = Math.max(
              0,
              Math.min(
                v.duration - 0.05,
                offset === undefined ? v.duration * fraction : v.duration - offset,
              ),
            ))
          },
          { fraction, offset },
        )
        await page.waitForFunction(() => {
          const v = document.querySelector('video')!
          return !v.seeking && v.readyState >= 2
        })
        const src = 'data:image/png;base64,' + (await player.screenshot()).toString('base64')
        const label = view + ' · ' + seconds.toFixed(1) + 's'
        panels.push(
          game
            ? { src, label, x: i * 400, y: 904 + index * 220, w: 400, h: 220 }
            : index === 0
              ? { src, label, x: (i % 2) * 452, y: 940 + Math.floor(i / 2) * 240, w: 452, h: 240 }
              : { src, label, x: 904 + i * 174, y: 940, w: 174, h: 480 },
        )
      }
    }
    const scene = run.agentCapture
    if (scene && (scene.id === 'agent' || scene.id === 'capture')) {
      const top = (game ? 856 : 896) + (hasVideo(run) && !stillsOnly ? (game ? 490 : 530) : 0)
      for (const [index, side] of ['before', 'after'].entries()) {
        const src =
          'data:image/png;base64,' +
          readFileSync(join(dir, 'scene-' + scene.id + '-' + side + '.png')).toString('base64')
        panels.push({
          src,
          label: scene.label + ' · ' + side.toUpperCase() + ' (supplemental)',
          x: index * 800,
          y: top,
          w: 800,
          h: 488,
        })
      }
    }
    await page.goto('about:blank')
    const image = await renderSheet(
      page,
      panels,
      'SHEET ID ' + code + '     MATCHED SCREENSHOTS',
      hasVideo(run) && !stillsOnly,
      game,
    )
    signal.throwIfAborted()
    return sheetSchema.parse({ code, image })
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close().catch(() => {})
  }
}

// Keep compositing separate from both untrusted app contexts.
export async function previewSheet(browser: Browser, frames: Map<string, Buffer>) {
  const page = await browser.newPage()
  try {
    const src = (view: string) => 'data:image/png;base64,' + frames.get(view)!.toString('base64')
    return await renderSheet(
      page,
      [
        { src: src('desktop'), label: 'Desktop', x: 0, y: 52, w: 1200, h: 580 },
        { src: src('mobile'), label: 'Mobile', x: 1200, y: 52, w: 400, h: 844 },
      ],
      'ORIGINAL · AFTER PROJECT CHECKS',
      false,
      false,
    )
  } finally {
    await page.close().catch(() => {})
  }
}

function renderSheet(
  page: Page,
  panels: { src: string; label: string; x: number; y: number; w: number; h: number }[],
  title: string,
  video: boolean,
  game: boolean,
) {
  return page.evaluate(
    async ({ panels, title, video, game }) => {
      const c = document.createElement('canvas')
      c.width = 1600
      c.height = Math.max(
        (game ? 856 : 896) + (video ? (game ? 490 : 530) : 0),
        ...panels.map((p) => p.y + p.h),
      )
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#15171c'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 30px monospace'
      ctx.fillText(title, 10, 35)
      if (video) ctx.fillText('AFTER     SAMPLED FRAMES', 10, game ? 890 : 928)
      for (const { src, label, x, y, w, h } of panels) {
        const img = new Image()
        img.src = src
        await img.decode()
        const scale = Math.min((w - 10) / img.width, (h - 36) / img.height)
        ctx.font = 'bold 19px sans-serif'
        ctx.fillText(label, x + 5, y + 22, w - 10)
        ctx.drawImage(
          img,
          x + Math.floor((w - img.width * scale) / 2),
          y + 29,
          img.width * scale,
          img.height * scale,
        )
      }
      // Stay within the image limits of the existing subscription adapters.
      for (const scale of [1, 0.85, 0.7]) {
        const out = document.createElement('canvas')
        out.width = c.width * scale
        out.height = c.height * scale
        out.getContext('2d')!.drawImage(c, 0, 0, out.width, out.height)
        const encoded = out.toDataURL().split(',')[1]
        if (encoded.length <= 5400000) return encoded
      }
      throw new Error('Visual evidence too large')
    },
    { panels, title, video, game },
  )
}
