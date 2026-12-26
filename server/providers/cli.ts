import type { Page } from 'playwright'
import { execute } from '../workspace.ts'

// Replay captured text in an inert terminal so commands cannot inject markup.
export async function terminal(
  page: Page,
  root: string,
  command: string[],
  criteria: string,
  signal: AbortSignal,
) {
  await page.setContent(`<!doctype html><meta charset="utf-8">
  <style>
    body{margin:0;background:#10141c;color:#e4e9f1;font:22px/1.5 monospace;padding:32px 42px}
    header{font:600 16px system-ui;color:#acb8cb;margin-bottom:32px;display:flex;align-items:center;gap:12px}
    i{display:inline-block;width:11px;height:11px;border-radius:50%;background:#48d9b8}
    pre{font:inherit;margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
    #cmd{color:#65dfc2;margin-bottom:14px}
    footer{margin-top:24px;color:#a6b2c7;font-size:17px}
  </style><header><i></i> Terminal</header><pre id="cmd"></pre><pre id="out"></pre><footer></footer>`)
  await page.locator('#cmd').evaluate((el, command) => {
    el.textContent = '$ ' + command
  }, command.join(' '))
  await page.waitForTimeout(300)
  const output = await execute(root, command, signal)
  if (!output.trim()) throw new Error('No terminal output to review.')
  if (criteria && !output.includes(criteria))
    throw new Error('Missing required output “' + criteria + '”.')
  await page.locator('#out').evaluate((el, value) => {
    el.textContent = value
  }, output)
  await page.locator('footer').evaluate((el) => {
    el.textContent = 'Process exited successfully · 0'
  })
  const screens = await page.evaluate(() =>
    Math.ceil(document.documentElement.scrollHeight / innerHeight),
  )
  if (screens > 16)
    throw new Error('Choose a shorter CLI example for the recording (16 screens maximum).')
  for (let i = 1; i < screens; i++) {
    await page.waitForTimeout(900)
    await page.evaluate(() => window.scrollBy(0, innerHeight - 60))
  }
  if (screens > 1) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(850)
    await page.evaluate(() => window.scrollTo(0, 0))
  }
  return output
}
