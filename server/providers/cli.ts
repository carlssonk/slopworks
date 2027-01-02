import type { Page } from 'playwright'
import { commandResult } from '../workspace.ts'
import type { Project, Run } from '../../src/model.ts'
import { commandEvidence, type RecordResult } from '../evidence.ts'

// Replay captured text in an inert terminal so commands cannot inject markup.
export async function terminal(
  page: Page,
  root: string,
  command: string[],
  options: Pick<Run, 'proof' | 'criteria'> & {
    project: Project
    signal: AbortSignal
    side: 'before' | 'after'
    record?: RecordResult
  },
) {
  const { criteria, signal, side, proof, record, project } = options
  const { regressions } = project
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
  const { code, output } = await commandResult(root, command, signal)
  if (record) commandEvidence(command, code, output, record, 'Invocation')
  if (proof?.kind === 'cli' && side === 'before') {
    if (code !== proof.code || !output.includes(proof.error))
      throw Error(
        'Defect not reproduced. Expected exit ' + proof.code + ' with “' + proof.error + '”.',
      )
  } else if (code !== 0 && (!record || proof || regressions?.length || criteria))
    throw Error(command[0] + ' exited with ' + code + ' ' + output.slice(-400))
  if (criteria && !output.includes(criteria))
    throw new Error('Missing required output “' + criteria + '”.')
  if (proof?.kind === 'cli' && side === 'after' && !output.includes(proof.result))
    throw Error('Expected successful output “' + proof.result + '”.')
  for (const saved of regressions ?? [])
    if (saved.proof?.kind === 'cli' && !output.includes(saved.proof.result))
      throw Error('Saved regression “' + saved.label + '” failed.')
  await page.locator('#out').evaluate((el, value) => {
    el.textContent = value
  }, output)
  await page.locator('footer').evaluate((el, exit) => {
    el.textContent = exit ? 'Exit ' + exit : 'Process exited successfully · 0'
    if (exit) el.style.color = '#ff967e'
  }, code)
  const screens = await page.evaluate(() =>
    Math.ceil(document.documentElement.scrollHeight / innerHeight),
  )
  // Long logs remain comparable even when only the beginning and end fit on video.
  for (let i = 1; i < Math.min(16, screens); i++) {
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
