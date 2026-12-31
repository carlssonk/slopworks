import { appHost } from './local-web.ts'
import { chromium, type Browser, type Page } from 'playwright'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { views, viewsFor, type Project, type Run, type View } from '../src/model.ts'
import {
  createReport,
  finishReport,
  recorder,
  commandEvidence,
  type RecordResult,
} from './evidence.ts'
import type { Verification } from '../src/verification.ts'
import { inSnapshot } from './workspace.ts'
import {
  openPage,
  runScenario,
  serveSnapshot,
  type WebHost,
  type WebApp,
} from './providers/browser.ts'
import { demonstrate, type Transitions } from './providers/demo.ts'
import { isolateClipboard } from './providers/clipboard.ts'
import type { Feature, Acceptance } from './feature.ts'

import { terminal } from './providers/cli.ts'
import { ownerFeature } from './proof.ts'

type Side = 'before' | 'after'
// The old importer generated body-only scenarios for arbitrary apps.
function runtimeProfile(p: Project): Project {
  const r = p.runner
  if (
    r?.kind === 'browser' &&
    p.visible.length === 1 &&
    p.visible[0] === 'body' &&
    r.steps.length === 2 &&
    r.steps.every((s) => 'visible' in s && s.visible === 'body')
  )
    return { ...p, visible: [], runner: { ...r, steps: [] } }
  return p
}
function withNavigation(p: Project, requirements?: Acceptance): Project {
  const nav = requirements?.[0]?.navigation
  const base = runtimeProfile(p)
  if (!nav?.length || base.runner?.kind !== 'browser') return base
  return { ...base, runner: { ...base.runner, steps: [...base.runner.steps, ...nav] } }
}
function logCommands(record: RecordResult) {
  return (label: string, args: string[], code: number, out: string) =>
    commandEvidence(args, code, out, record, label)
}
function codeOnly(p: Project) {
  return p.runner?.kind === 'cli' && !p.runner.command.length
}
type Capture = {
  record?: RecordResult
  report?: Verification
  browser: Browser
  project: Project
  side: Side
  sha: string
  dir: string
  criteria: string
  proof?: Run['proof']
  signal: AbortSignal
  filmed: boolean
  defect?: boolean
  quiet?: boolean

  feature?: Feature
  baseline?: Buffer
  replay?: Transitions
  root?: string | WebApp
}

async function capture(c: Capture, group: View[]) {
  const { project: p, side, root, signal, proof } = c
  const runner = p.runner
  const viewport = views[group[0]]
  const scratch =
    runner && c.report?.media === 'recording' && !c.replay && !c.quiet
      ? mkdtempSync(join(c.dir, 'video-'))
      : undefined
  let demo: Awaited<ReturnType<typeof demonstrate>> | undefined
  const transitions: Transitions = new Map()
  const pages = new Map<View, Page>()
  const frames = new Map<View, Buffer>()
  const errors: string[] = []
  const exceptions: string[] = []
  let beforeAction = -1
  const openContext = (video: boolean) =>
    c.browser.newContext({
      javaScriptEnabled: !!runner,
      viewport,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      acceptDownloads: false,
      recordVideo: video && scratch ? { dir: scratch, size: viewport } : undefined,
    })
  let recording = !!scratch
  const context = await openContext(recording).catch((error) => {
    signal.throwIfAborted()
    if (!recording || !c.report) throw error
    recording = false
    c.report.media = 'stills'
    c.record?.('Slopworks', group.join(' + ') + ' · Recording', {
      status: 'unavailable',
      detail: (error as Error).message,
    })
    return openContext(false)
  })
  context.setDefaultTimeout(5000)
  context.on('page', (page) => {
    page.on('pageerror', (error) => exceptions.push(error.message))
    if (context.pages().length > group.length) {
      errors.push('Unexpected popup')
      void page.close().catch(() => {})
    }
  })
  let checkAssets: (() => void) | undefined
  try {
    checkAssets = await serveSnapshot(context, p, c.sha, root)
    for (const view of group) {
      signal.throwIfAborted()
      const page = await context.newPage()
      pages.set(view, page)
      if (
        c.feature?.requirements.some((r) => r.clipboard && (!r.view || r.view === view)) &&
        (side === 'after' || c.replay)
      )
        await isolateClipboard(page)
      if (runner?.kind === 'cli') {
        const output = await terminal(
          page,
          root as string,
          runner.command,
          c.criteria,
          signal,
          side === 'before' && proof?.kind === 'cli' ? proof : undefined,
          c.record
            ? (code, output) =>
                commandEvidence(runner.command, code, output, c.record!, 'Invocation')
            : undefined,
          !!c.record && !proof && !p.regressions?.length && !c.criteria,
        )
        if (side === 'after' && proof?.kind === 'cli' && !output.includes(proof.result))
          throw Error('Expected successful output “' + proof.result + '”.')
        for (const saved of p.regressions ?? [])
          if (saved.proof?.kind === 'cli' && !output.includes(saved.proof.result))
            throw Error('Saved regression “' + saved.label + '” failed.')
        frames.set(view, Buffer.from(output))
      } else {
        const query = runner?.kind === 'game' ? '?seed=' + runner.seed + '&role=' + view : ''
        await openPage(page, typeof root === 'object' ? root.entry : p.entry, query)
      }
    }
    checkAssets()
    const startup = proof?.kind === 'startup' && side === 'before'
    if (!startup && exceptions.length && (!c.record || proof || c.replay))
      throw Error('Browser error: ' + exceptions[0])
    if (startup) {
      // Only a matching exception from loading the original app can replace
      // its usual scenario. Asset, popup, setup and other errors still block.
      const page = pages.get(group[0])!
      await page.waitForTimeout(500)
      if (
        exceptions.length !== 1 ||
        !exceptions[0].includes(proof.error) ||
        (await page.getByText(proof.result, { exact: true }).filter({ visible: true }).count())
      )
        throw Error(
          'Defect not reproduced. Expected startup error “' +
            proof.error +
            '” and a missing result on ' +
            group[0] +
            '.',
        )
      exceptions.pop()
    } else if (runner?.kind !== 'cli' && !(exceptions.length && c.record && c.quiet)) {
      // A broken startup can prevent the scenario on the initial inspection.
      // A specific startup proof, when requested, is checked separately above.
      try {
        await runScenario(p, pages, side, c.criteria, signal, c.filmed)
      } catch (error) {
        if (exceptions.length) throw Error('Browser error: ' + exceptions[0])
        throw error
      }
    }
    async function shows(view: View, text: string) {
      return (
        (await pages
          .get(view)!
          .getByText(text, { exact: true })
          .filter({ visible: true })
          .count()) > 0
      )
    }
    if (proof?.kind === 'game') {
      const other = proof.role === 'host' ? 'guest' : 'host'
      if (!(await shows(other, proof.preserve)))
        throw Error('Expected preserved ' + other + ' result “' + proof.preserve + '”.')
      const seen = await shows(proof.role, proof.result)
      if (side === 'before' && seen)
        throw Error('Defect not reproduced. Original ' + proof.role + ' already shows the result.')
      if (side === 'after' && !seen)
        throw Error('Expected ' + proof.role + ' result “' + proof.result + '”.')
    }
    if (proof?.kind === 'startup' && side === 'after' && !(await shows(group[0], proof.result)))
      throw Error('Expected successful startup result “' + proof.result + '”.')
    for (const saved of p.regressions ?? []) {
      const check = saved.proof
      if (!check || check.kind === 'cli') continue
      if (
        check.kind === 'startup'
          ? !(await shows(group[0], check.result))
          : !(await shows(check.role, check.result)) ||
            !(await shows(check.role === 'host' ? 'guest' : 'host', check.preserve))
      )
        throw Error('Saved regression “' + saved.label + '” failed.')
    }
    for (const [view, page] of pages) {
      signal.throwIfAborted()
      if (c.filmed)
        await page
          .locator('slopworks-pointer,slopworks-click')
          .evaluateAll((nodes) => nodes.forEach((n) => n.remove()))
      if (c.quiet) continue
      const screenshot = () =>
        page.screenshot({
          path: c.replay || c.quiet ? undefined : join(c.dir, view + '-' + side + '.png'),
          animations: 'disabled',
          timeout: 12000,
        })
      let image: Buffer
      try {
        image = await screenshot()
      } catch (error) {
        signal.throwIfAborted()
        if (!c.report || c.replay || c.defect) throw error
        c.report.media = 'none'
        c.record?.('Slopworks', view + ' · Screenshot', {
          status: 'unavailable',
          detail: (error as Error).message,
        })
        continue
      }

      if (c.replay && !c.baseline?.equals(image)) {
        // Allow one more paint, without repeating any actions or accepting
        // a different starting view as evidence of a behavior change.
        await page.waitForTimeout(250)
        image = await screenshot()
        if (!c.baseline?.equals(image))
          throw new Error('The starting view changed during baseline replay on ' + view + '.')
      }
      if (!frames.has(view)) frames.set(view, image)
    }
    // Compare the same point in both sessions. Candidate-only actions can
    // change the layout or throw errors without any equivalent on Before.
    if (c.record && runner?.kind !== 'cli' && !startup && !c.replay) {
      for (const [view, page] of pages) {
        const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        c.record?.('Slopworks', view + ' · Horizontal overflow', {
          status: 'observed',
          value: Math.max(0, width) + ' px',
        })
      }
    }
    const initialExceptions = exceptions.length
    if (c.feature && (side === 'after' || c.replay)) {
      const page = pages.get(group[0])!
      page.on('dialog', async (dialog) => {
        if (dialog.type() === 'confirm' || dialog.type() === 'alert')
          await dialog.accept().catch(() => {})
        else {
          errors.push('Unexpected prompt')
          await dialog.dismiss().catch(() => {})
        }
      })
      const comparison = c.replay
        ? { replay: c.replay }
        : c.defect || (frames.has(group[0]) && c.baseline?.equals(frames.get(group[0])!))
          ? { record: transitions }
          : undefined
      demo = await demonstrate(page, c.feature, signal, comparison, group[0], () => {
        beforeAction = exceptions.length
      })
      if (demo.difference && c.defect && proof?.kind === 'browser') {
        const first = proof.cases[0]
        if (demo.difference.step !== (first.field ? 3 : 2))
          throw Error('Defect not reproduced. Only a neighboring example failed on Before.')
        if (
          first.preserve &&
          (await page.locator(first.preserve).filter({ visible: true }).count()) !== 1
        )
          throw Error('Expected the preserved element on Before after the first example.')
      }
    } else if (runner && !c.quiet) {
      // Keep motion visible after reaching a manual scene on either commit.
      const scene =
        recording && c.report?.manual && runner.kind === 'browser' && runner.steps.length
      await pages.get(group[0])!.waitForTimeout(scene ? 6000 : 900)
    }
    checkAssets()
    if (errors.length) throw new Error('Browser error: ' + errors[0])
    // A thrown error alone proves nothing. Only a completed action whose
    // expected result was independently observed on After may explain one
    // exception on Before. Startup, navigation and earlier errors stay fatal.
    const crash =
      c.defect && c.replay && demo?.difference && beforeAction === 0 && exceptions.length === 1
    if (exceptions.length && !crash && (!c.record || proof || c.replay))
      throw new Error('Browser error: ' + exceptions[0])
    if (runner && runner.kind !== 'cli' && !startup && c.record && !c.replay) {
      const initial = demo ? exceptions.slice(0, initialExceptions) : exceptions
      c.record(
        'Slopworks',
        group.join(' + ') + ' · No page exceptions',
        initial.length
          ? { status: 'failed', detail: initial.slice(0, 3).join('\n') }
          : { status: 'passed' },
      )
      if (demo && exceptions.length > initialExceptions)
        c.record('Slopworks', group.join(' + ') + ' · Demo exceptions', {
          status: 'failed',
          detail: exceptions.slice(initialExceptions, initialExceptions + 3).join('\n'),
        })
    }
    await context.close()
    if (recording && scratch) {
      for (const [view, page] of pages) {
        try {
          const file = await page.video()!.path()
          if (!statSync(file).size) throw new Error('Missing recording for ' + view)
          renameSync(file, join(c.dir, view + '-' + side + '.webm'))
        } catch (error) {
          signal.throwIfAborted()
          if (!c.report) throw error
          if (c.report.media === 'recording') c.report.media = 'stills'
          c.record?.('Slopworks', view + ' · Recording', {
            status: 'unavailable',
            detail: (error as Error).message,
          })
        }
      }
    }
    return {
      frames,
      transitions,
      difference: demo?.difference,
      crash: crash ? exceptions[0].slice(0, 160) : undefined,
    }
  } catch (error) {
    signal.throwIfAborted()
    checkAssets?.()
    throw error
  } finally {
    await context.close().catch(() => {})
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
}

async function savedChecks(c: Capture, group: View[]) {
  for (const saved of c.project.regressions ?? []) {
    if (!saved.feature?.requirements.some((r) => !r.view || r.view === group[0])) continue
    try {
      await capture(
        {
          ...c,
          project: withNavigation(c.project, saved.feature.requirements),
          record: undefined,
          side: 'after',
          quiet: true,
          feature: saved.feature,
        },
        group,
      )
    } catch (e) {
      throw Error(
        'Saved regression “' +
          saved.label +
          '” on ' +
          group[0] +
          ' failed. ' +
          (e as Error).message,
      )
    }
  }
}

// Exercise the pinned commit without saving media or creating a review.
export async function rehearseProject(
  p: Project,
  sha: string,
  signal: AbortSignal,

  options?: { proof?: Run['proof']; host?: WebHost; observe?: boolean; report?: Verification },
) {
  signal.throwIfAborted()
  p = runtimeProfile(p)
  const record = options?.report && recorder(options.report, 'before')
  if (codeOnly(p)) {
    if (options?.proof || p.regressions?.length)
      throw Error('A saved proof requires a runnable example.')
    await inSnapshot(p, sha, signal, async () => {}, record && logCommands(record))
    return {
      checks: ['Isolated snapshot', ...(p.runner?.check ? ['Project check'] : [])],
      controls: [],
      observation: undefined,
      image: undefined,
    }
  }
  const browser = await chromium.launch()
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  const names = viewsFor(p.runner?.kind)
  try {
    let built = false
    const run = async (root?: string | WebApp, vite = false) => {
      built = vite
      for (const group of p.runner?.kind === 'game' ? [names] : names.map((v) => [v])) {
        const c: Capture = {
          browser,
          project: p,
          sha,
          signal,
          root,
          proof: options?.proof,
          record,
          quiet: true,

          side: 'before',
          criteria: '',
          dir: '',
          filmed: false,
        }
        await capture(c, group)
        await savedChecks(c, group)
      }
    }
    if (p.runner && p.runner.kind !== 'cli' && p.runner.web) {
      await appHost(p, signal, options?.host)(sha, run, record && logCommands(record))
    } else if (p.runner) await inSnapshot(p, sha, signal, run, record && logCommands(record))
    else await run()

    signal.throwIfAborted()
    const checks = [
      p.runner?.setup && 'Setup',
      built && 'Local Vite build',
      p.runner?.check && 'Project checks',
      ...names,
    ].filter(Boolean)
    return { checks }
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}
function baselineProof(run: Run) {
  const startup = (run.requirements ?? run.feature?.requirements)?.[0]?.startup
  return run.proof ?? (startup ? { kind: 'startup' as const, ...startup } : undefined)
}

export async function verify(
  p: Project,
  run: Run,
  dir: string,
  signal: AbortSignal,
  host?: WebHost,
) {
  signal.throwIfAborted()
  if (!run.candidate || run.base === run.candidate)
    throw Error('The selected revisions are identical.')
  const requirements = run.requirements ?? run.feature?.requirements
  const report: Verification = createReport(p, run)
  run.verification = report
  const original = runtimeProfile(p)
  p = withNavigation(p, requirements)
  if (requirements?.[0]?.manual) {
    if (run.rerecord || run.defect || run.proof || run.feature)
      throw Error('This check needs a runnable example.')
    report.manual = requirements[0].label
  }
  report.navigation = requirements?.[0]?.navigation?.map((step) =>
    JSON.stringify(step).slice(0, 760),
  )

  if (codeOnly(p)) {
    if (run.criteria || run.proof || run.feature || p.regressions?.length)
      throw Error('A required assertion needs a runnable example.')
    for (const side of ['before', 'after'] as const) {
      await inSnapshot(
        p,
        side === 'before' ? run.base : run.candidate,
        signal,
        async () => {},
        logCommands(recorder(report, side)),
      )
    }
    return ['Compared pinned revisions']
  }
  Object.assign(report, { media: p.runner ? 'recording' : 'stills' })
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
    const viteChecks: string[] = []
    const proof = baselineProof(run)
    const baseline = new Map<View, Buffer>()
    const transitions = new Map<View, Transitions>()
    const differences: string[] = []
    let changed = false
    for (const phase of ['before', 'after', 'replay'] as const) {
      const replay = phase === 'replay'
      if (replay) {
        // Incidental pixel changes cannot substitute for reproducing a defect.
        if (
          (changed && !run.defect) ||
          run.base === run.candidate ||
          runner?.kind !== 'browser' ||
          !transitions.size
        )
          break
      }
      const side = phase === 'after' ? 'after' : 'before'
      signal.throwIfAborted()
      const sha = side === 'before' ? run.base : run.candidate!
      const check = async (root?: string | WebApp, vite = false) => {
        if (vite && !replay)
          viteChecks.push((side === 'before' ? 'Before' : 'After') + ' · Local Vite build passed')
        // Replaying the failing interaction stops as soon as the difference
        // is established. Run the other owner examples in a fresh baseline.
        if (
          phase === 'before' &&
          run.defect &&
          run.proof?.kind === 'browser' &&
          run.proof.cases.length > 1
        ) {
          const feature = ownerFeature({ kind: 'browser', cases: run.proof.cases.slice(1) })
          for (const group of groups) {
            try {
              await capture(
                {
                  browser,
                  project: p,
                  sha,
                  signal,
                  root,
                  side: 'after',
                  criteria: '',
                  dir,
                  filmed: false,
                  quiet: true,
                  feature,
                },
                group,
              )
            } catch (e) {
              signal.throwIfAborted()
              throw Error(
                'Neighboring examples must already pass on Before. ' + (e as Error).message,
              )
            }
          }
        }
        if (!replay && p.regressions?.length) {
          for (const group of groups)
            await savedChecks(
              {
                browser,
                project: original,
                sha,
                signal,
                root,
                side,
                criteria: '',
                dir,
                filmed: false,
              },
              group,
            )
        }
        for (const group of groups) {
          const view = group[0]
          if (replay && !transitions.has(view)) continue
          const {
            frames,
            transitions: observed,
            difference,
            crash,
          } = await capture(
            {
              browser,
              report,
              record: replay ? undefined : recorder(report, side),
              defect: run.defect,
              baseline:
                (!changed || run.defect) && runner?.kind === 'browser'
                  ? baseline.get(view)
                  : undefined,
              replay: replay ? transitions.get(view) : undefined,
              filmed: !!run.feature,
              feature: run.feature,
              proof,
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
          if (replay) {
            if (!difference) {
              for (const version of ['before', 'after'] as const)
                recorder(report, version)('Slopworks', view + ' · Interaction replay', {
                  status: 'observed',
                  value: 'Matched',
                })
            }
            if (difference) {
              const { step, label } = difference
              differences.push(
                `Behavior change on ${view} · Demo step ${step} failed on Before and passed on After · ${label}${crash ? ' · Before exception: ' + crash : ''}`,
              )
            }
            continue
          }
          if (observed.size) transitions.set(view, observed)
          for (const [view, frame] of frames) {
            if (side === 'before') baseline.set(view, frame)
            else if (!baseline.get(view)?.equals(frame)) changed = true
          }
        }
      }
      try {
        if (runner && runner.kind !== 'cli' && runner.web) {
          const results = await appHost(p, signal, host)(
            sha,
            check,
            replay ? undefined : logCommands(recorder(report, side)),
          )
          if (!replay)
            webChecks.push((side === 'before' ? 'Before' : 'After') + ' · ' + results.join(' · '))
        } else if (runner)
          await inSnapshot(
            p,
            sha,
            signal,
            check,
            logCommands(replay ? () => {} : recorder(report, side)),
          )
        else await check()
      } catch (error) {
        signal.throwIfAborted()
        if (replay) {
          if (run.defect || proof)
            throw new Error('Baseline replay failed. ' + (error as Error).message)
          recorder(report, 'before')('Slopworks', 'Optional demo replay', {
            status: 'unavailable',
            detail: (error as Error).message,
          })
          break
        }
        throw new Error(side + ' verification failed. ' + (error as Error).message)
      }
    }
    if (run.defect && !differences.length)
      throw Error(
        'Defect not reproduced. No failing interaction on Before was shown to pass on After.',
      )
    const specific =
      proof?.kind === 'cli'
        ? [
            'Before · exit ' + proof.code + ' with “' + proof.error + '”',
            'After · exit 0 with “' + proof.result + '”',
          ]
        : proof?.kind === 'startup'
          ? [
              'Before · startup exception “' + proof.error + '” on both screens',
              'After · loaded “' + proof.result + '” with no exception on both screens',
              'Original scenario skipped because startup failed. Candidate scenario passed.',
            ]
          : proof?.kind === 'game'
            ? [
                proof.role + ' · “' + proof.result + '” missing before and present after',
                'Other player · “' + proof.preserve + '” preserved on both commits',
              ]
            : []
    finishReport(report, original, run, proof, differences, changed)
    return [
      ...webChecks,
      ...viteChecks,
      ...(runner?.check &&
      report.observations.some(
        (r) =>
          r.label.startsWith('Project check · ') &&
          r.before?.status === 'passed' &&
          r.after?.status === 'passed',
      )
        ? ['Project checks passed on both commits']
        : []),
      ...(!webChecks.length && runner?.setup ? ['Setup completed on both commits'] : []),

      ...specific,
      ...(p.regressions ?? []).map((r) => 'Saved regression passed on both commits · ' + r.label),
      ...(runner?.kind === 'cli'
        ? [changed ? 'Terminal output changed' : 'Terminal output unchanged']
        : [
            runner?.kind === 'game'
              ? 'Host and guest matched seed ' + runner.seed
              : report.media === 'none'
                ? 'Desktop and mobile sessions completed'
                : 'Desktop and mobile captures completed',
            ...(report.media === 'none'
              ? []
              : [changed ? 'Captured views changed' : 'Captured views are identical']),
            ...(run.defect && differences.length
              ? ['Defect reproduced on Before and fixed on After']
              : []),
            ...(run.defect && proof?.kind === 'browser' && proof.cases.length > 1
              ? ['Neighboring examples passed on Before and After']
              : []),
            ...differences,
            ...(runner?.steps.length && proof?.kind !== 'startup'
              ? [runner.steps.length + ' scenario steps passed on both commits']
              : []),
          ]),
      ...(report.media === 'recording' ? ['Before and after recordings saved'] : []),
      ...(run.feature?.requirements.flatMap((r, i) =>
        r.clipboard
          ? [
              `Exact text verified · Simulated clipboard ${r.clipboard === 'write' ? 'write' : 'denial and fallback'} · ${r.view ?? 'desktop and mobile'} · Test ${i + 1}`,
            ]
          : [],
      ) ?? []),
      ...(run.criteria ? ['Required text visible: ' + run.criteria] : []),
    ]
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}
