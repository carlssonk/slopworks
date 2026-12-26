import { chromium } from 'playwright'
import { join, posix } from 'node:path'
import { mkdirSync } from 'node:fs'
import { devices, type Project, type Run } from '../src/model.ts'
import { blob } from './git.ts'
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
}
const origin = 'https://slopworks.invalid'
export async function verify(p: Project, run: Run, dir: string, signal: AbortSignal) {
  mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch()
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close)
  try {
    let changed = false
    for (const [device, viewport] of Object.entries(devices)) {
      let baseline: Buffer | undefined
      for (const side of ['before', 'after']) {
        signal.throwIfAborted()
        const sha = side === 'before' ? run.base : run.candidate!
        const context = await browser.newContext({
          javaScriptEnabled: false,
          serviceWorkers: 'block',
          viewport,
          offline: false,
          reducedMotion: 'reduce',
        })
        const page = await context.newPage()
        const missing = new Set<string>()
        await context.route('**/*', async (route) => {
          const url = new URL(route.request().url())
          const file = url.pathname.slice(1)
          const contentType = types[posix.extname(file).toLowerCase()]
          try {
            if (
              url.origin === origin &&
              contentType &&
              /^[\w.-]+(\/[\w.-]+)*$/.test(file) &&
              !file.split('/').some((s) => s.startsWith('.'))
            ) {
              const body = blob(p.path, sha, file)
              await route.fulfill({
                contentType,
                body,
                headers: {
                  'Content-Security-Policy':
                    "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:",
                },
              })
              return
            }
          } catch {
            /* Missing asset is reported as a failed check below. */
          }
          missing.add(url.pathname)
          await route.abort().catch(() => {})
        })
        await page.goto(origin + '/' + p.entry, { timeout: 15000, waitUntil: 'load' })
        for (const selector of p.visible) {
          if (!(await page.locator(selector).first().isVisible()))
            throw new Error(device + ' ' + side + ' is missing a visible ' + selector)
        }
        if (
          side === 'after' &&
          run.criteria &&
          !(await page.getByText(run.criteria, { exact: false }).first().isVisible())
        )
          throw new Error(device + ' is missing required text “' + run.criteria + '”.')
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
          throw new Error(device + ' ' + side + ' overflows horizontally.')
        const image = await page.screenshot({
          path: join(dir, device + '-' + side + '.png'),
          animations: 'disabled',
          timeout: 12000,
        })
        if (missing.size)
          throw new Error('Failed to load ' + Array.from(missing).slice(0, 3).join(', '))
        if (baseline && !image.equals(baseline)) changed = true
        baseline = image
        await context.close()
      }
    }
    if (!changed) throw new Error('The captured views are identical. No visible change to review.')
    return [
      'Desktop and mobile captures completed',
      'Visible elements: ' + p.visible.join(', '),
      'No horizontal overflow',
      'Visible change detected',
      ...(run.criteria ? ['Required text visible: ' + run.criteria] : []),
    ]
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}
