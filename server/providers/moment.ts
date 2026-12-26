import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { views, type Moment } from '../../src/model.ts'

// Decode the retained recording locally. The client never supplies a path or image.
export async function extractMoment(
  video: string,
  output: string,
  mark: Moment,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const browser = await chromium.launch()
  const abort = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    const page = await browser.newPage({ viewport: views[mark.device] })
    page.setDefaultTimeout(5000)
    await page.goto(pathToFileURL(video).href)
    const player = page.locator('video')
    await player.evaluate((el: HTMLVideoElement, seconds) => {
      el.pause()
      el.controls = false
      if (!Number.isFinite(el.duration) || seconds > el.duration + 0.01)
        throw new Error('Timestamp is outside the recording.')
      el.currentTime = Math.min(seconds, Math.max(0, el.duration - 0.01))
    }, mark.seconds)
    await page.waitForFunction(() => {
      const v = document.querySelector('video')!
      return !v.seeking && v.readyState >= 2
    })
    await player.screenshot({ path: output })
    return output
  } finally {
    signal.removeEventListener('abort', abort)
    await browser.close()
  }
}
