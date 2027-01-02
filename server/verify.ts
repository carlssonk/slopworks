import { scratch } from './process.ts'
import { errorMessage } from '../src/errors.ts'
import { appHost } from './local-web.ts'
import { chromium, type Browser, type Page } from 'playwright'
import { join } from 'node:path'
import { mkdirSync, renameSync, statSync } from 'node:fs'
import { codeOnly, views, viewsFor, type Project, type Run, type View } from '../src/model.ts'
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
  if (!nav?.length || p.runner?.kind !== 'browser') return p
  return { ...p, runner: { ...p.runner, steps: [...p.runner.steps, ...nav] } }
}
function logCommands(record: RecordResult) {
  return (label: string, args: string[], code: number, out: string) =>
    commandEvidence(args, code, out, record, label)
}
type Session = {
  browser: Browser
  project: Project
  sha: string
  signal: AbortSignal
  root?: string | WebApp
}

type Capture = Session & {
  side: Side
  feature?: Feature
} & (
    | { mode: 'check'; proof?: never; defect?: never }
    | ({ proof?: Run['proof']; defect?: boolean } & (
        | {
            mode: 'compare'
            dir: string
            report: Verification
            criteria: string
            baseline?: Buffer
          }
        | { mode: 'replay'; baseline: Buffer; transitions: Transitions }
      ))
  )

async function checkPages(c: Capture, pages: Map<View, Page>, view: View, exceptions: string[]) {
  const { project: p, proof, side, signal } = c
  function pageFor(view: View) {
    const page = pages.get(view)
    if (!page) throw Error('Missing capture page for ' + view)
    return page
  }
  async function shows(view: View, text: string) {
    return (
      (await pageFor(view).getByText(text, { exact: true }).filter({ visible: true }).count()) > 0
    )
  }
  const page = pageFor(view)
  const startup = proof?.kind === 'startup' && side === 'before'
  if (startup) {
    // Only a matching exception from loading the original app can replace
    // its usual scenario. Asset, popup, setup and other errors still block.
    await page.waitForTimeout(500)
    if (
      exceptions.length !== 1 ||
      !exceptions[0].includes(proof.error) ||
      (await shows(view, proof.result))
    )
      throw Error(
        `Defect not reproduced. Expected startup error “${proof.error}” and a missing result on ${view}.`,
      )
    exceptions.pop()
  } else if (p.runner?.kind !== 'cli') {
    if (exceptions.length && (c.mode !== 'compare' || proof))
      throw Error('Browser error: ' + exceptions[0])
    const criteria = c.mode === 'compare' ? c.criteria : ''
    const filmed = c.mode !== 'check' && !!c.feature
    try {
      await runScenario(p, pages, side, criteria, signal, filmed)
    } catch (error) {
      if (exceptions.length) throw Error('Browser error: ' + exceptions[0])
      throw error
    }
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
  if (proof?.kind === 'startup' && side === 'after' && !(await shows(view, proof.result)))
    throw Error('Expected successful startup result “' + proof.result + '”.')
  for (const saved of p.regressions ?? []) {
    const check = saved.proof
    if (!check || check.kind === 'cli') continue
    if (
      check.kind === 'startup'
        ? !(await shows(view, check.result))
        : !(await shows(check.role, check.result)) ||
          !(await shows(check.role === 'host' ? 'guest' : 'host', check.preserve))
    )
      throw Error('Saved regression “' + saved.label + '” failed.')
  }
  return { page, startup }
}

async function captureFrames(
  c: Capture,
  pages: Map<View, Page>,
  frames: Map<View, Buffer>,
  unavailable: (label: string, error: unknown) => void,
) {
  if (c.mode === 'check') return
  for (const [view, page] of pages) {
    c.signal.throwIfAborted()
    if (c.feature)
      await page
        .locator('slopworks-pointer,slopworks-click')
        .evaluateAll((nodes) => nodes.forEach((n) => n.remove()))
    const screenshot = () =>
      page.screenshot({
        path: c.mode === 'compare' ? join(c.dir, `${view}-${c.side}.png`) : undefined,
        animations: 'disabled',
        timeout: 12000,
      })
    let image: Buffer
    try {
      image = await screenshot()
    } catch (error) {
      c.signal.throwIfAborted()
      if (c.mode === 'replay' || c.defect) throw error
      c.report.media = 'none'
      unavailable(view + ' · Screenshot', error)
      continue
    }

    if (c.mode === 'replay' && !c.baseline.equals(image)) {
      // Allow one more paint, without repeating any actions or accepting
      // a different starting view as evidence of a behavior change.
      await page.waitForTimeout(250)
      image = await screenshot()
      if (!c.baseline.equals(image))
        throw new Error('The starting view changed during baseline replay on ' + view + '.')
    }
    if (!frames.has(view)) frames.set(view, image)
  }
}

async function runDemo(
  c: Capture,
  feature: Feature,
  page: Page,
  view: View,
  frame: Buffer | undefined,
  exceptions: string[],
) {
  let prompt = false
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'confirm' || dialog.type() === 'alert')
      await dialog.accept().catch(() => {})
    else {
      prompt = true
      await dialog.dismiss().catch(() => {})
    }
  })
  const transitions: Transitions = new Map()
  const comparison =
    c.mode === 'replay'
      ? { replay: c.transitions }
      : c.defect || (c.mode === 'compare' && frame && c.baseline?.equals(frame))
        ? { record: transitions }
        : undefined
  let beforeAction = -1
  const { difference } = await demonstrate(page, feature, c.signal, comparison, view, () => {
    beforeAction = exceptions.length
  })
  if (prompt) throw Error('Browser error: Unexpected prompt')
  if (difference && c.defect && c.proof?.kind === 'browser') {
    const first = c.proof.cases[0]
    if (difference.step !== (first.field ? 3 : 2))
      throw Error('Defect not reproduced. Only a neighboring example failed on Before.')
    if (
      first.preserve &&
      (await page.locator(first.preserve).filter({ visible: true }).count()) !== 1
    )
      throw Error('Expected the preserved element on Before after the first example.')
  }
  // An exception is evidence only after a completed action whose result passed on After.
  const crash =
    c.defect && c.mode === 'replay' && difference && beforeAction === 0 && exceptions.length === 1
      ? exceptions[0].slice(0, 160)
      : undefined
  return { transitions, difference, crash }
}

async function capture(c: Capture, group: View[]) {
  const { project: p, side, root, signal, feature, proof } = c
  const { runner } = p
  const [view] = group
  const viewport = views[view]
  const compare = c.mode === 'compare' ? c : undefined
  const record = compare && recorder(compare.report, side)
  const replay = c.mode === 'replay'
  const demoFeature = side === 'after' || replay ? feature : undefined
  using video = compare?.report.media === 'recording' ? scratch('video', compare.dir) : undefined
  const pages = new Map<View, Page>()
  const frames = new Map<View, Buffer>()
  let popup = false
  const exceptions: string[] = []
  const openContext = (enabled: boolean) =>
    c.browser.newContext({
      javaScriptEnabled: !!runner,
      viewport,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      acceptDownloads: false,
      recordVideo: enabled && video ? { dir: video.path, size: viewport } : undefined,
    })
  function unavailable(label: string, error: unknown) {
    signal.throwIfAborted()
    if (!compare || !record) throw error
    if (compare.report.media === 'recording') compare.report.media = 'stills'
    record('Slopworks', label, {
      status: 'unavailable',
      detail: errorMessage(error),
    })
  }
  let recording = !!video
  const context = await openContext(recording).catch((error) => {
    if (!recording) throw error
    recording = false
    unavailable(group.join(' + ') + ' · Recording', error)
    return openContext(false)
  })
  context.setDefaultTimeout(5000)
  context.on('page', (page) => {
    page.on('pageerror', (error) => exceptions.push(error.message))
    if (context.pages().length > group.length) {
      popup = true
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
      if (demoFeature?.requirements.some((r) => r.clipboard && (!r.view || r.view === view)))
        await isolateClipboard(page)
      if (runner?.kind === 'cli') {
        if (typeof root !== 'string') throw Error('Missing terminal workspace.')
        const output = await terminal(page, root, runner.command, {
          ...c,
          criteria: compare?.criteria ?? '',
          record,
        })
        frames.set(view, Buffer.from(output))
      } else {
        const query = runner?.kind === 'game' ? '?seed=' + runner.seed + '&role=' + view : ''
        await openPage(page, typeof root === 'object' ? root.entry : p.entry, query)
      }
    }
    checkAssets()
    const { page, startup } = await checkPages(c, pages, view, exceptions)
    const observe = runner?.kind !== 'cli' && !startup ? record : undefined
    await captureFrames(c, pages, frames, unavailable)
    // Compare the same point in both sessions. Candidate-only actions can
    // change the layout or throw errors without any equivalent on Before.
    if (observe)
      for (const [view, page] of pages) {
        const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        observe('Slopworks', view + ' · Horizontal overflow', {
          status: 'observed',
          value: Math.max(0, width) + ' px',
        })
      }
    const initialExceptions = exceptions.length
    const demo = demoFeature
      ? await runDemo(c, demoFeature, page, view, frames.get(view), exceptions)
      : undefined
    if (!demo && runner && c.mode !== 'check') {
      // Keep motion visible after reaching a manual scene on either commit.
      const scene =
        recording && compare?.report.manual && runner.kind === 'browser' && runner.steps.length
      await page.waitForTimeout(scene ? 6000 : 900)
    }
    checkAssets()
    if (popup) throw Error('Browser error: Unexpected popup')
    if (exceptions.length && demo?.crash === undefined && (!record || proof))
      throw Error('Browser error: ' + exceptions[0])
    if (runner && observe) {
      const initial = demo ? exceptions.slice(0, initialExceptions) : exceptions
      const label = group.join(' + ')
      observe(
        'Slopworks',
        label + ' · No page exceptions',
        initial.length
          ? { status: 'failed', detail: initial.slice(0, 3).join('\n') }
          : { status: 'passed' },
      )
      if (demo && exceptions.length > initialExceptions)
        observe('Slopworks', label + ' · Demo exceptions', {
          status: 'failed',
          detail: exceptions.slice(initialExceptions, initialExceptions + 3).join('\n'),
        })
    }
    await context.close()
    if (recording && compare) {
      for (const [view, page] of pages) {
        try {
          const file = await page.video()?.path()
          if (!file || !statSync(file).size) throw new Error('Missing recording for ' + view)
          renameSync(file, join(compare.dir, view + '-' + side + '.webm'))
        } catch (error) {
          unavailable(view + ' · Recording', error)
        }
      }
    }
    return { frames, ...demo }
  } catch (error) {
    await context.close().catch(() => {})
    signal.throwIfAborted()
    checkAssets?.()
    throw error
  }
}

async function savedChecks(c: Session, group: View[]) {
  const [view] = group
  for (const saved of c.project.regressions ?? []) {
    if (!saved.feature?.requirements.some((r) => !r.view || r.view === view)) continue
    try {
      await capture(
        {
          ...c,
          project: withNavigation(c.project, saved.feature.requirements),
          mode: 'check',
          side: 'after',
          feature: saved.feature,
        },
        group,
      )
    } catch (e) {
      throw Error(`Saved regression “${saved.label}” on ${view} failed. ${errorMessage(e)}`)
    }
  }
}

async function withBrowser<T>(signal: AbortSignal, visit: (browser: Browser) => Promise<T>) {
  signal.throwIfAborted()
  const browser = await chromium.launch()
  const close = () => void browser.close().catch(() => {})
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    return await visit(browser)
  } finally {
    signal.removeEventListener('abort', close)
    await browser.close()
  }
}

function groupsFor({ runner }: Project) {
  const views = viewsFor(runner?.kind)
  return runner?.kind === 'game' ? [views] : views.map((view) => [view])
}

async function visitSnapshot(
  p: Project,
  sha: string,
  signal: AbortSignal,
  host: WebHost | undefined,
  visit: (root?: string | WebApp, vite?: boolean) => Promise<void>,
  evidence?: RecordResult | 'replay',
) {
  const { runner } = p
  const log = typeof evidence === 'function' ? logCommands(evidence) : undefined
  if (runner && runner.kind !== 'cli' && runner.web)
    return appHost(p, signal, host)(sha, visit, log)
  // During replay check failures are observations, already logged on Before.
  if (runner) return inSnapshot(p, sha, signal, visit, evidence === 'replay' ? () => {} : log)
  return visit()
}

// Exercise the pinned commit without saving media or creating a review.
export async function rehearseProject(
  project: Project,
  sha: string,
  signal: AbortSignal,
  host?: WebHost,
) {
  signal.throwIfAborted()
  const p = runtimeProfile(project)
  if (codeOnly(p.runner)) {
    if (p.regressions?.length) throw Error('A saved proof requires a runnable example.')
    await inSnapshot(p, sha, signal, async () => {})
    return { checks: ['Isolated snapshot', ...(p.runner?.check ? ['Project check'] : [])] }
  }
  return withBrowser(signal, async (browser) => {
    const groups = groupsFor(p)
    const checks: string[] = []
    if (p.runner?.setup) checks.push('Setup')
    await visitSnapshot(p, sha, signal, host, async (root, vite) => {
      if (vite) checks.push('Local Vite build')
      const session = { browser, project: p, sha, signal, root }
      for (const group of groups) {
        await capture({ ...session, mode: 'check', side: 'before' }, group)
        await savedChecks(session, group)
      }
    })
    signal.throwIfAborted()
    if (p.runner?.check) checks.push('Project checks')
    return { checks: checks.concat(groups.flat()) }
  })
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
  p = withNavigation(original, requirements)
  if (requirements?.[0]?.manual) {
    if (run.rerecord || run.defect || run.proof || run.feature)
      throw Error('This check needs a runnable example.')
    report.manual = requirements[0].label
  }
  report.navigation = requirements?.[0]?.navigation?.map((step) =>
    JSON.stringify(step).slice(0, 760),
  )

  if (codeOnly(p.runner)) {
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
  report.media = p.runner ? 'recording' : 'stills'
  mkdirSync(dir, { recursive: true })
  const candidate = run.candidate
  return withBrowser(signal, async (browser) => {
    const runner = p.runner
    const groups = groupsFor(p)
    const webChecks: string[] = []
    const viteChecks: string[] = []
    const startup = requirements?.[0]?.startup
    const proof = run.proof ?? (startup ? { kind: 'startup' as const, ...startup } : undefined)
    const neighbors =
      run.defect && proof?.kind === 'browser' && proof.cases.length > 1
        ? ownerFeature({ kind: 'browser', cases: proof.cases.slice(1) })
        : undefined
    const baseline = new Map<View, Buffer>()
    const transitions = new Map<View, Transitions>()
    const differences: string[] = []
    let changed = false
    for (const phase of ['before', 'after', 'replay'] as const) {
      const replay = phase === 'replay'
      // Incidental pixel changes cannot substitute for reproducing a defect.
      if (replay && ((changed && !run.defect) || !transitions.size)) break
      const side = phase === 'after' ? 'after' : 'before'
      signal.throwIfAborted()
      const sha = side === 'before' ? run.base : candidate
      const check = async (root?: string | WebApp, vite = false) => {
        const session = { browser, project: p, sha, signal, root }
        if (vite && !replay)
          viteChecks.push((side === 'before' ? 'Before' : 'After') + ' · Local Vite build passed')
        // Replaying the failing interaction stops as soon as the difference
        // is established. Run the other owner examples in a fresh baseline.
        if (phase === 'before' && neighbors) {
          for (const group of groups) {
            try {
              await capture({ ...session, mode: 'check', side: 'after', feature: neighbors }, group)
            } catch (e) {
              signal.throwIfAborted()
              throw Error('Neighboring examples must already pass on Before. ' + errorMessage(e))
            }
          }
        }
        if (!replay && original.regressions?.length)
          for (const group of groups) await savedChecks({ ...session, project: original }, group)
        for (const group of groups) {
          const [view] = group
          const common = {
            ...session,
            proof,
            side,
            feature: run.feature,
            defect: run.defect,
          } as const
          const before = baseline.get(view)
          if (replay) {
            const history = transitions.get(view)
            if (!history) continue
            if (!before) throw Error('Missing starting view for replay on ' + view)
            const { difference, crash } = await capture(
              { ...common, mode: 'replay', baseline: before, transitions: history },
              group,
            )
            if (!difference) {
              for (const version of ['before', 'after'] as const)
                recorder(report, version)('Slopworks', view + ' · Interaction replay', {
                  status: 'observed',
                  value: 'Matched',
                })
            } else {
              const { step, label } = difference
              differences.push(
                `Behavior change on ${view} · Demo step ${step} failed on Before and passed on After · ${label}${crash ? ' · Before exception: ' + crash : ''}`,
              )
            }
            continue
          }
          const { frames, transitions: observed } = await capture(
            {
              ...common,
              mode: 'compare',
              report,
              dir,
              criteria: side === 'after' ? run.criteria : '',
              baseline: (!changed || run.defect) && runner?.kind === 'browser' ? before : undefined,
            },
            group,
          )
          if (observed?.size) transitions.set(view, observed)
          for (const [view, frame] of frames) {
            if (side === 'before') baseline.set(view, frame)
            else if (!baseline.get(view)?.equals(frame)) changed = true
          }
        }
      }
      try {
        const results = await visitSnapshot(
          p,
          sha,
          signal,
          host,
          check,
          replay ? 'replay' : recorder(report, side),
        )
        if (!replay && results)
          webChecks.push((side === 'before' ? 'Before' : 'After') + ' · ' + results.join(' · '))
      } catch (error) {
        signal.throwIfAborted()
        if (replay) {
          if (run.defect || proof) throw new Error('Baseline replay failed. ' + errorMessage(error))
          recorder(report, 'before')('Slopworks', 'Optional demo replay', {
            status: 'unavailable',
            detail: errorMessage(error),
          })
          break
        }
        throw new Error(side + ' verification failed. ' + errorMessage(error))
      }
    }
    if (run.defect && !differences.length)
      throw Error(
        'Defect not reproduced. No failing interaction on Before was shown to pass on After.',
      )
    finishReport(report, original, run, proof, differences, changed)
    const checks = [...webChecks, ...viteChecks]
    if (
      runner?.check &&
      report.observations.some(
        (row) =>
          row.label.startsWith('Project check · ') &&
          row.before?.status === 'passed' &&
          row.after?.status === 'passed',
      )
    )
      checks.push('Project checks passed on both commits')
    if (!webChecks.length && runner?.setup) checks.push('Setup completed on both commits')
    if (proof?.kind === 'cli') {
      checks.push(
        `Before · exit ${proof.code} with “${proof.error}”`,
        `After · exit 0 with “${proof.result}”`,
      )
    } else if (proof?.kind === 'startup') {
      checks.push(
        `Before · startup exception “${proof.error}” on both screens`,
        `After · loaded “${proof.result}” with no exception on both screens`,
        'Original scenario skipped because startup failed. Candidate scenario passed.',
      )
    } else if (proof?.kind === 'game') {
      checks.push(
        `${proof.role} · “${proof.result}” missing before and present after`,
        `Other player · “${proof.preserve}” preserved on both commits`,
      )
    }
    for (const regression of p.regressions ?? [])
      checks.push('Saved regression passed on both commits · ' + regression.label)
    if (runner?.kind === 'cli')
      checks.push(changed ? 'Terminal output changed' : 'Terminal output unchanged')
    else {
      if (runner?.kind === 'game') checks.push('Host and guest matched seed ' + runner.seed)
      else
        checks.push(
          report.media === 'none'
            ? 'Desktop and mobile sessions completed'
            : 'Desktop and mobile captures completed',
        )
      if (report.media !== 'none')
        checks.push(changed ? 'Captured views changed' : 'Captured views are identical')
      if (run.defect) checks.push('Defect reproduced on Before and fixed on After')
      if (neighbors) checks.push('Neighboring examples passed on Before and After')
      checks.push(...differences)
      if (runner?.steps.length && proof?.kind !== 'startup')
        checks.push(runner.steps.length + ' scenario steps passed on both commits')
    }
    if (report.media === 'recording') checks.push('Before and after recordings saved')
    for (const [i, r] of run.feature?.requirements.entries() ?? []) {
      if (!r.clipboard) continue
      const action = r.clipboard === 'write' ? 'write' : 'denial and fallback'
      checks.push(
        `Exact text verified · Simulated clipboard ${action} · ${r.view ?? 'desktop and mobile'} · Test ${i + 1}`,
      )
    }
    if (run.criteria) checks.push('Required text visible: ' + run.criteria)
    return checks
  })
}
