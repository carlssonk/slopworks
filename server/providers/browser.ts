import { join, posix } from 'node:path'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import type { BrowserContext, Page } from 'playwright'
import type { Project, Step, View } from '../../src/model.ts'
import { gesture } from './demo.ts'
import { blob } from '../git.ts'

const origin = 'https://slopworks.invalid'
export type WebApp = {
  entry: string
  request(data: {
    method: string
    path: string
    headers: Record<string, string>
    body?: string
  }): Promise<{ status: number; headers: Record<string, string>; body: string }>
}
export type WebHost = (sha: string, visit: (app: WebApp) => Promise<void>) => Promise<string[]>
async function serveApp(context: BrowserContext, app: WebApp) {
  const failed = new Set<string>()
  await context.routeWebSocket('**/*', (ws) => ws.close())
  await context.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    try {
      if (url.origin !== origin) throw new Error('External requests are blocked.')
      const headers = await req.allHeaders()
      const allowed = ['accept', 'content-type', 'cookie', 'accept-language', 'range']
      const reply = await app.request({
        path: url.pathname + url.search,
        method: req.method(),
        headers: Object.fromEntries(
          Object.entries(headers).filter(([key]) => allowed.includes(key)),
        ),
        body: req.postDataBuffer()?.toString('base64'),
      })
      const safeHeaders = Object.fromEntries(
        Object.entries(reply.headers).filter(([key]) =>
          ['content-type', 'location', 'cache-control', 'set-cookie', 'content-language'].includes(
            key,
          ),
        ),
      )
      safeHeaders['content-security-policy'] =
        "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-src 'none'"
      if (reply.status >= 400 && !['fetch', 'xhr'].includes(req.resourceType()))
        failed.add(url.pathname + ' HTTP ' + reply.status)
      await route.fulfill({
        status: reply.status,
        headers: safeHeaders,
        body: Buffer.from(reply.body, 'base64'),
      })
    } catch (error) {
      failed.add(url.pathname + ' ' + (error as Error).message.slice(0, 160))
      await route.abort().catch(() => {})
    }
  })
  return () => {
    if (failed.size)
      throw new Error('App request failed. ' + Array.from(failed).slice(0, 3).join(', '))
  }
}

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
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
export async function serveSnapshot(
  context: BrowserContext,
  p: Project,
  sha: string,
  root?: string | WebApp,
) {
  if (typeof root === 'object') return serveApp(context, root)
  const missing = new Set<string>()
  const policy =
    "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; form-action 'none'; base-uri 'none';" +
    (root ? " script-src 'self' 'unsafe-inline'; connect-src 'self';" : '')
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
        const path = root && join(root, file)
        if (path && (realpathSync(path) !== path || !statSync(path).isFile()))
          throw new Error('Invalid asset')
        const body = path ? readFileSync(path) : blob(p.path, sha, file)
        await route.fulfill({ contentType, body, headers: { 'Content-Security-Policy': policy } })
        return
      }
    } catch {
      /* Report the asset with the rest of the failed requests. */
    }
    missing.add(url.pathname)
    await route.abort().catch(() => {})
  })
  return () => {
    if (missing.size)
      throw new Error('Failed to load ' + Array.from(missing).slice(0, 3).join(', '))
  }
}

export async function openPage(page: Page, entry: string, query = '') {
  await page.goto(origin + '/' + entry + query, { waitUntil: 'load', timeout: 15000 })
}
async function checkPage(page: Page, visible: string[], label: string, criteria: string) {
  for (const selector of visible) {
    if (!(await page.locator(selector).first().isVisible()))
      throw new Error(label + ' is missing a visible ' + selector)
  }
  if (criteria && !(await page.getByText(criteria, { exact: false }).first().isVisible()))
    throw new Error(label + ' is missing required text “' + criteria + '”.')
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
    throw new Error(label + ' overflows horizontally.')
}
async function perform(page: Page, step: Step, filmed: boolean) {
  if (filmed && 'click' in step) return gesture(page, step.click, 'click')
  if (filmed && 'fill' in step) return gesture(page, step.fill, 'fill', step.value)
  if ('click' in step) await page.locator(step.click).click()
  else if ('fill' in step) await page.locator(step.fill).fill(step.value)
  else if ('press' in step) await page.keyboard.press(step.press)
  else if ('visible' in step) await page.locator(step.visible).first().waitFor({ state: 'visible' })
  else await page.getByText(step.text, { exact: false }).first().waitFor({ state: 'visible' })
}

export async function runScenario(
  p: Project,
  pages: Map<View, Page>,
  side: string,
  criteria: string,
  signal: AbortSignal,
  filmed = false,
) {
  const runner = p.runner
  const [defaultView] = pages.keys()
  if (runner && runner.kind !== 'cli') {
    for (const [index, step] of runner.steps.entries()) {
      signal.throwIfAborted()
      const view = step.role ?? defaultView
      const page = pages.get(view)!
      try {
        await page.waitForTimeout(250)
        await perform(page, step, filmed)
      } catch (e) {
        throw new Error(view + ' step ' + (index + 1) + ' failed. ' + String(e))
      }
    }
  }
  for (const [view, page] of pages) {
    signal.throwIfAborted()
    await checkPage(page, p.visible, view + ' ' + side, criteria)
    if (runner?.kind === 'game') {
      const data = await page
        .locator('[data-seed][data-role]')
        .first()
        .evaluate((el) => [el.getAttribute('data-seed'), el.getAttribute('data-role')])
      if (data[0] !== String(runner.seed) || data[1] !== view)
        throw new Error('Mismatched game seed or role for ' + view)
    }
  }
}
