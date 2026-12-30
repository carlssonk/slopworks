import { appHost } from './local-web.ts'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import type { Project, Run } from '../src/model.ts'
import { snapshot } from './git.ts'
import { openPage, serveSnapshot, type WebHost, type WebApp } from './providers/browser.ts'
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
  host?: WebHost,
) {
  const prepare = (root: string) => {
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
  }
  const render = async (directory: string | WebApp) => {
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
      await openPage(page, typeof directory === 'string' ? 'index.html' : directory.entry)
      await page.locator('body[data-ready="true"]').waitFor({ state: 'attached', timeout: 15000 })
      const image = await page.screenshot({ timeout: 5000 })
      check()
      if (failed) throw Error('Scene failed to render.')
      return image
    } finally {
      await ctx.close()
    }
  }
  if (p.runner && p.runner.kind !== 'cli' && p.runner.web) {
    let rendered: Buffer | undefined
    await appHost(p, signal, host)(
      sha,
      async (app) => {
        rendered = await render(app)
      },
      undefined,
      prepare,
    )
    if (!rendered) throw Error('Missing scene.')
    return rendered
  }
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-scene-'))
  try {
    await snapshot(p, sha, root, signal, 'scene')
    prepare(root)
    return await render(await buildVite(p, root, signal, execute))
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
  host?: WebHost,
) {
  if (
    !run.sceneModule ||
    !run.candidate ||
    !run.verification?.manual ||
    !run.checks?.length ||
    run.repositories ||
    p.entry !== 'index.html' ||
    p.runner?.kind !== 'browser'
  )
    return
  const signal = AbortSignal.any([parent, AbortSignal.timeout(Math.min(budget, 90000))])
  try {
    const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'], timeout: 10000 })
    const close = () => void browser.close().catch(() => {})
    signal.addEventListener('abort', close, { once: true })
    try {
      const before = await frame(browser, p, run.base, run.sceneModule, signal, host)
      const after = await frame(browser, p, run.candidate, run.sceneModule, signal, host)
      signal.throwIfAborted()
      if (before.equals(after)) {
        run.checks.push('Agent scene was identical on both commits. Inspect the change manually.')
        return
      }
      const scene = { id: 'agent', label: 'Agent scene', width: 1280, height: 720, video: false }
      writeFileSync(join(dir, 'scene-agent-before.png'), before)
      writeFileSync(join(dir, 'scene-agent-after.png'), after)
      writeFileSync(
        join(dir, 'scenes.tmp'),
        JSON.stringify({
          base: run.base,
          candidate: run.candidate,
          scenes: [scene],
        }),
      )
      renameSync(join(dir, 'scenes.tmp'), join(dir, 'scenes.json'))
      run.checks.push('Agent scene rendered on both commits. Check the result by eye.')
      return scene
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
