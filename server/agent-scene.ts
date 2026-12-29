import { mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import type { Project, Run } from '../src/model.ts'
import { snapshot } from './git.ts'
import { openPage, serveSnapshot } from './providers/browser.ts'
import { buildVite } from './vite.ts'
import { execute } from './workspace.ts'

// Replay one browser module against both revisions, separate from the ordinary
// verification builds. The module is never imported by the runner or published.
async function frame(
  browser: Browser,
  p: Project,
  sha: string,
  source: string,
  signal: AbortSignal,
) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-scene-'))
  try {
    await snapshot(p, sha, root, signal, 'scene')
    writeFileSync(join(root, 'slopworks-scene.js'), source, { flag: 'wx' })
    writeFileSync(
      join(root, 'slopworks-view.js'),
      `
      import render from './slopworks-scene.js'
      Promise.resolve(render(60)).then(() => {document.body.dataset.ready='true'})
    `,
      { flag: 'wx' },
    )
    writeFileSync(
      join(root, 'index.html'),
      '<!doctype html><body style="margin:0;overflow:hidden"><script type="module" src="/slopworks-view.js"></script></body>',
    )
    const directory = await buildVite(p, root, signal, execute)
    signal.throwIfAborted()
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    try {
      await ctx.routeWebSocket('**/*', (ws) => ws.close())
      const check = await serveSnapshot(ctx, p, sha, directory)
      const page = await ctx.newPage()
      let failed = false
      page.on('pageerror', () => {
        failed = true
      })
      await openPage(page, 'index.html')
      await page.locator('body[data-ready="true"]').waitFor({ state: 'attached', timeout: 15000 })
      const image = await page.screenshot({ timeout: 5000 })
      check()
      if (failed) throw Error('Scene failed to render.')
      return image
    } finally {
      await ctx.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export async function captureAgentScene(
  p: Project,
  run: Run,
  dir: string,
  parent: AbortSignal,
  budget = 90000,
) {
  if (
    !run.sceneModule ||
    !run.candidate ||
    !run.verification?.manual ||
    !run.checks?.length ||
    p.github ||
    run.repositories ||
    p.entry !== 'index.html' ||
    p.runner?.kind !== 'browser' ||
    p.runner.web
  )
    return
  const signal = AbortSignal.any([parent, AbortSignal.timeout(Math.min(budget, 90000))])
  try {
    const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'], timeout: 10000 })
    const close = () => void browser.close().catch(() => {})
    signal.addEventListener('abort', close, { once: true })
    try {
      const before = await frame(browser, p, run.base, run.sceneModule, signal)
      const after = await frame(browser, p, run.candidate, run.sceneModule, signal)
      signal.throwIfAborted()
      if (before.equals(after)) {
        run.checks.push('Agent scene was identical on both commits. Inspect the change manually.')
        return
      }
      writeFileSync(join(dir, 'scene-agent-before.png'), before)
      writeFileSync(join(dir, 'scene-agent-after.png'), after)
      writeFileSync(
        join(dir, 'scenes.tmp'),
        JSON.stringify({
          base: run.base,
          candidate: run.candidate,
          scenes: [{ id: 'agent', label: 'Agent scene', width: 1280, height: 720, video: false }],
        }),
      )
      renameSync(join(dir, 'scenes.tmp'), join(dir, 'scenes.json'))
      run.checks.push('Agent scene rendered on both commits. Check the result by eye.')
    } finally {
      signal.removeEventListener('abort', close)
      await browser.close()
    }
  } catch {
    parent.throwIfAborted()
    run.checks.push(
      'Could not render the proposed scene on both commits. Only the original app captures are available.',
    )
  }
}
