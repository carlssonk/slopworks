import { join, posix } from 'node:path'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import type { BrowserContext, Page } from 'playwright'
import type { Project, Step, View } from '../../src/model.ts'
import { blob } from '../git.ts'

const origin = 'https://slopworks.invalid'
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
  root?: string,
) {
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
async function perform(page: Page, step: Step) {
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
        await perform(page, step)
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
