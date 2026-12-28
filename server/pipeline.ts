import { git, propose, reapply, validateChanges } from './git.ts'
import type { Builder } from './builder.ts'
import type { Project, Run } from '../src/model.ts'
import { planAcceptance } from './feature.ts'
import { verify, type Planning, type DemoTimings } from './verify.ts'
import type { WebHost } from './providers/browser.ts'
import { DemoError } from './providers/demo.ts'

export async function produce(
  p: Project,
  run: Run,
  parent: Run | undefined,
  dir: string,
  signal: AbortSignal,
  builder: Builder,
  image?: string,
  phase?: (value: Run['phase'] | 'verifying' | 'checkpoint') => Promise<void>,
  host?: WebHost,
) {
  const resume = run.resume === 'verification'
  const rehearse = run.rerecord || run.refresh || resume
  const ask = builder.ask
  if (
    run.visualRepair &&
    (!parent?.candidate || parent.base !== run.base || parent.project !== run.project)
  )
    throw new Error('The original visual review is unavailable.')
  if (run.requirements && !ask && !run.visualRepair)
    throw new Error('This retry requires the original verification planner.')
  if (run.refresh || run.visualRepair) run.feature = parent?.feature
  let planning: Planning | undefined
  if (p.runner?.kind === 'browser' && !run.refresh && !run.visualRepair && ask) {
    const query = (prompt: string) => ask(prompt, signal)
    if (!run.requirements) await phase?.('criteria')
    const requirements = run.requirements ?? (await planAcceptance(query, p, run))
    run.requirements = requirements
    planning = {
      requirements,
      ask: async (prompt: string) => {
        await phase?.('plan')
        try {
          return await query(prompt)
        } finally {
          await phase?.(undefined)
        }
      },
    }
    await phase?.(undefined)
  }
  let start = run.refresh ? run.base : (parent?.candidate ?? run.base)
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    await candidate(p, run, parent, start, signal, builder, image)
    if (attempt) await phase?.(undefined)
    if (attempt === 0) await phase?.('verifying')
    if (!rehearse) await phase?.('checkpoint')
    try {
      const timings: DemoTimings = new Map()
      const checks = await verify(p, run, dir, signal, planning, host, timings)
      signal.throwIfAborted()
      delete run.repairReason
      delete run.requirements
      run.checks = checks
      return timings
    } catch (error) {
      signal.throwIfAborted()
      const message = (error as Error).message
      if (
        !planning ||
        rehearse ||
        attempt ||
        !(error instanceof DemoError || message.startsWith('after verification failed.')) ||
        (error instanceof DemoError && error.planFailure)
      )
        throw error
      // Only code gets a repair. Keep the approved regression steps and the
      // original acceptance criteria fixed, including failed assertions.
      await phase?.('repair')
      start = run.candidate!
      run.repaired = true
      run.repairReason = message.slice(0, 600)
    }
  }
}

export async function candidate(
  p: Project,
  run: Run,
  parent: Run | undefined,
  start: string,
  signal: AbortSignal,
  builder: Builder,
  image?: string,
) {
  if (run.resume === 'verification' && !run.repairReason) {
    const saved = run.saved
    if (
      !saved ||
      !/^([a-f0-9]{40})$/.test(saved.sha) ||
      git(p.path, 'rev-parse', 'refs/slopworks/' + saved.source) !== saved.sha ||
      git(p.path, 'show', '-s', '--format=%P', saved.sha) !== run.base
    )
      throw new Error('Saved candidate changed. Use Edit & retry to rebuild.')
    validateChanges(p, run, saved.sha)
    run.candidate = saved.sha
    run.refNamespace = 'refs/slopworks/'
    git(p.path, 'update-ref', run.refNamespace + run.id, saved.sha)
  } else if (run.rerecord) {
    if (
      !parent?.candidate ||
      parent.base !== run.base ||
      parent.project !== run.project ||
      !builder.ask
    )
      throw new Error('Cannot record this revision.')
    run.candidate = parent.candidate
    run.refNamespace = 'refs/slopworks/'
    git(p.path, 'update-ref', run.refNamespace + run.id, run.candidate)
  } else {
    const updates = run.refresh
      ? reapply(p, parent!, run.base)
      : await builder(p, run, start, signal, image)
    signal.throwIfAborted()
    run.candidate = propose(p, run, start, updates)
  }
  run.diff = git(
    p.path,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--text',
    '--no-renames',
    run.base,
    run.candidate,
  )
  if (run.diff.length > 400000) throw new Error('Diff too large. Request a smaller change.')
  if (run.rerecord && run.diff !== parent!.diff) throw new Error('Review diff changed.')
}
