import { chromium, type Browser, type Page } from 'playwright'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { views, viewsFor, type Project, type Run, type View } from '../src/model.ts'
import { inSnapshot } from './workspace.ts'
import {
  openPage,
  runScenario,
  serveSnapshot,
  type WebHost,
  type WebApp,
} from './providers/browser.ts'
import { DemoError, demonstrate, inspectPage } from './providers/demo.ts'
import { PlanError, planDemo, type Feature, type Acceptance, type Ask } from './feature.ts'
import { terminal } from './providers/cli.ts'

type Side = 'before' | 'after'
// Seconds before the end of each recording. Measuring from the end
// avoids guessing how long the page took to load before the demo.
export type DemoTimings = Map<View, number[]>
type Capture = {
  timings?: DemoTimings
  browser: Browser
  project: Project
  side: Side
  sha: string
  dir: string
  criteria: string
  signal: AbortSignal
  filmed: boolean
  feature?: Feature
  root?: string | WebApp
}

async function capture(c: Capture, group: View[]) {
  const { project: p, side, root, signal } = c
  const runner = p.runner
  const viewport = views[group[0]]
  const scratch = runner ? mkdtempSync(join(c.dir, 'video-')) : undefined
  const pages = new Map<View, Page>()
  const frames = new Map<View, Buffer>()
  const errors: string[] = []
  const context = await c.browser.newContext({
    javaScriptEnabled: !!runner,
    viewport,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    acceptDownloads: false,
    recordVideo: scratch ? { dir: scratch, size: viewport } : undefined,
  })
  context.setDefaultTimeout(5000)
  context.on('page', (page) => {
    page.on('pageerror', (error) => errors.push(error.message))
    if (context.pages().length > group.length) {
      errors.push('Unexpected popup')
      void page.close().catch(() => {})
    }
  })
  try {
    const checkAssets = await serveSnapshot(context, p, c.sha, root)
    for (const view of group) {
      signal.throwIfAborted()
      const page = await context.newPage()
      pages.set(view, page)
      if (runner?.kind === 'cli') {
        const output = await terminal(page, root as string, runner.command, c.criteria, signal)
        frames.set(view, Buffer.from(output))
      } else {
        const query = runner?.kind === 'game' ? '?seed=' + runner.seed + '&role=' + view : ''
        await openPage(page, typeof root === 'object' ? root.entry : p.entry, query)
      }
    }
    if (runner?.kind !== 'cli') await runScenario(p, pages, side, c.criteria, signal, c.filmed)
    for (const [view, page] of pages) {
      signal.throwIfAborted()
      if (c.filmed)
        await page
          .locator('slopworks-pointer,slopworks-click')
          .evaluateAll((nodes) => nodes.forEach((n) => n.remove()))
      const image = await page.screenshot({
        path: join(c.dir, view + '-' + side + '.png'),
        animations: 'disabled',
        timeout: 12000,
      })
      if (!frames.has(view)) frames.set(view, image)
    }
    if (c.feature && side === 'after') {
      const page = pages.get(group[0])!
      page.on('dialog', async (dialog) => {
        if (dialog.type() === 'confirm' || dialog.type() === 'alert')
          await dialog.accept().catch(() => {})
        else {
          errors.push('Unexpected prompt')
          await dialog.dismiss().catch(() => {})
        }
      })
      try {
        const actions = await demonstrate(page, c.feature, signal)
        if (c.timings && actions.length) {
          const end = performance.now()
          const first = actions[0],
            last = actions.at(-1)!
          // Successive gestures share a boundary. Sample inside the last
          // gesture so the two middle frames do not repeat that instant.
          const times =
            actions.length === 1
              ? [first.before, (first.before + first.after) / 2, first.after, end - 180]
              : [
                  first.before,
                  first.after,
                  last.before + Math.min(290, (last.after - last.before) / 2),
                  last.after + 180,
                ]
          c.timings.set(
            group[0],
            times.map((t) => (end - t) / 1000),
          )
        } else c.timings?.delete(group[0])
      } catch (e) {
        if (e instanceof DemoError && e.planFailure) {
          throw new DemoError(
            e.message + '\nObserved UI: ' + (await inspectPage(page)).slice(0, 1600),
            true,
          )
        }
        throw e
      }
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1))
        throw new DemoError('The feature overflows horizontally.')
    } else if (runner) await pages.get(group[0])!.waitForTimeout(900)
    checkAssets()
    if (errors.length) throw new Error('Browser error: ' + errors[0])
    await context.close()
    if (scratch) {
      for (const [view, page] of pages) {
        const file = await page.video()!.path()
        if (!statSync(file).size) throw new Error('Missing recording for ' + view)
        renameSync(file, join(c.dir, view + '-' + side + '.webm'))
      }
    }
    return frames
  } finally {
    await context.close().catch(() => {})
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
}

// Inspect the rendered candidate without filming model latency or failed attempts.
async function observe(
  browser: Browser,
  p: Project,
  run: Run,
  root: string | WebApp,
  signal: AbortSignal,
) {
  const rendered: string[] = []
  for (const view of ['desktop', 'mobile'] as const) {
    const context = await browser.newContext({
      viewport: views[view],
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    context.setDefaultTimeout(5000)
    try {
      const assets = await serveSnapshot(context, p, run.candidate!, root)
      const page = await context.newPage()
      await openPage(page, typeof root === 'object' ? root.entry : p.entry)
      await runScenario(p, new Map([[view, page]]), 'after', run.criteria, signal)
      rendered.push(view + ' after regression steps: ' + (await inspectPage(page)))
      assets()
    } finally {
      await context.close()
    }
  }
  return rendered.join('\n')
}
export type Planning = { requirements: Acceptance; ask: Ask }
export async function verify(
  p: Project,
  run: Run,
  dir: string,
  signal: AbortSignal,
  planning?: Planning,
  host?: WebHost,
  timings?: DemoTimings,
) {
  mkdirSync(dir, { recursive: true })
  signal.throwIfAborted()
  const browser = await chromium.launch()
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    const runner = p.runner
    const names = viewsFor(runner?.kind)
    const groups = runner?.kind === 'game' ? [names] : names.map((view) => [view])
    const webChecks: string[] = []
    const baseline = new Map<View, Buffer>()
    let changed = false
    for (const side of ['before', 'after'] as const) {
      signal.throwIfAborted()
      const sha = side === 'before' ? run.base : run.candidate!
      const check = async (root?: string | WebApp) => {
        let rendered = ''
        let replanned = !!run.feature
        if (side === 'after' && planning && root && !run.feature) {
          rendered = await observe(browser, p, run, root, signal)
          try {
            run.feature = await planDemo(planning.ask, p, run, planning.requirements, rendered)
          } catch (e) {
            if (!(e instanceof Error && e.message.startsWith('Verifier returned'))) throw e
            replanned = true
            run.feature = await planDemo(
              planning.ask,
              p,
              run,
              planning.requirements,
              rendered,
              undefined,
              e.message,
            )
          }
        }
        // If the plan targets the wrong element or proves no effect, correct it once and recapture
        // both viewports from scratch with the same plan.
        for (;;) {
          try {
            for (const group of groups) {
              const frames = await capture(
                {
                  browser,
                  timings,
                  filmed: !!planning || !!run.feature,
                  feature: run.feature,
                  project: p,
                  side,
                  sha,
                  dir,
                  criteria: side === 'after' ? run.criteria : '',
                  signal,
                  root,
                },
                group,
              )
              for (const [view, frame] of frames) {
                if (side === 'before') baseline.set(view, frame)
                else if (!baseline.get(view)?.equals(frame)) changed = true
              }
            }
            break
          } catch (e) {
            if (!planning || replanned || !(e instanceof DemoError && e.planFailure)) throw e
            replanned = true
            changed = false
            run.feature = await planDemo(
              planning.ask,
              p,
              run,
              planning.requirements,
              rendered,
              run.feature,
              e.message,
            )
          }
        }
      }
      try {
        if (runner && runner.kind !== 'cli' && runner.web) {
          if (!host) throw new Error('App verification requires Cloudflare Containers.')
          const results = await host(sha, check)
          webChecks.push((side === 'before' ? 'Before' : 'After') + ' · ' + results.join(' · '))
        } else if (runner) await inSnapshot(p, sha, signal, check)
        else await check()
      } catch (error) {
        if (error instanceof DemoError || error instanceof PlanError) throw error
        throw new Error(side + ' verification failed. ' + (error as Error).message)
      }
    }
    if (!changed) throw new Error('The captured views are identical. No visible change to review.')
    return [
      ...webChecks,
      ...(!webChecks.length && runner?.setup ? ['Setup completed on both commits'] : []),
      ...(!webChecks.length && runner?.check ? ['Project checks passed on both commits'] : []),
      ...(runner?.kind === 'cli'
        ? ['Both commands exited with code 0', 'Terminal output changed']
        : [
            runner?.kind === 'game'
              ? 'Host and guest matched seed ' + runner.seed
              : 'Desktop and mobile captures completed',
            'Visible elements: ' + p.visible.join(', '),
            'No horizontal overflow',
            'Visible change detected',
            ...(runner ? [runner.steps.length + ' scenario steps passed on both commits'] : []),
          ]),
      ...(runner ? ['Before and after recordings saved'] : []),
      ...(run.criteria ? ['Required text visible: ' + run.criteria] : []),
    ]
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}
