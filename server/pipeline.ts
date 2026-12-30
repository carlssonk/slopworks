import { Answered } from './conversations.ts'
import { git, propose, reapply, validateChanges } from './git.ts'
import type { Builder } from './builder.ts'
import type { Project, Run } from '../src/model.ts'
import { advisory, layered } from '../src/layers.ts'
import { check, reviewWithWarning } from './advisory.ts'
import { planAcceptance, setAcceptance, verificationQuestions } from './feature.ts'
import {
  checkBaseline,
  baselineProof,
  runtimeProfile,
  withNavigation,
  type Planning,
  type DemoTimings,
} from './verify.ts'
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
  deadline?: number,
) {
  p = runtimeProfile(p)
  const resume = run.resume === 'verification'
  const rehearse = run.rerecord || run.refresh || resume
  const ask = builder.ask
  if (
    run.visualRepair &&
    (!parent?.candidate || parent.base !== run.base || parent.project !== run.project)
  )
    throw new Error('The original visual review is unavailable.')
  if (run.requirements && !run.requirements[0]?.manual && !ask && !run.visualRepair && !run.proof)
    throw new Error('This retry requires the original verification planner.')
  if (run.refresh || run.rerecord) {
    run.proposal = parent?.proposal
    run.invalidProposal = parent?.invalidProposal
    run.native = parent?.native
    run.sceneModule = parent?.sceneModule
  }
  if (run.refresh || run.visualRepair) {
    run.feature = parent?.feature
    if (parent?.requirements?.[0]?.manual) run.requirements = parent.requirements
  }
  if (p.runner?.kind === 'cli' && !p.runner.command.length && run.criteria)
    throw Error(
      'A required output needs a terminal command. Configure one or clear the required output.',
    )
  const initialProof = baselineProof(run)

  // A plain run starts the agent straight away.
  const planned = layered(run, 'criteria')
  if (!rehearse && planned) {
    await phase?.('preflight')
    const observe =
      !!p.shareRuntime &&
      !run.autonomy &&
      !parent &&
      run.provider !== 'Sample' &&
      (!run.proof || run.proof.kind === 'browser')
    p = await checkBaseline(p, run.base, signal, host, initialProof, observe)
    await phase?.(undefined)
  }
  let planning: Planning | undefined
  if (
    planned &&
    p.runner?.kind === 'browser' &&
    !run.refresh &&
    !run.visualRepair &&
    !run.proof &&
    ask
  ) {
    const questions = verificationQuestions(run, ask, signal, phase)
    if (!run.requirements) await phase?.('criteria')
    const requirements = run.requirements ?? (await planAcceptance(questions.criteria, p, run))
    setAcceptance(run, requirements)
    const proof = baselineProof(run)
    if (((proof && !initialProof) || requirements[0]?.navigation?.length) && !rehearse)
      await checkBaseline(
        withNavigation({ ...p, regressions: undefined }, requirements),
        run.base,
        signal,
        host,
        proof,
      )
    planning = { requirements, ask: questions.demo }
    await phase?.(undefined)
  }
  let start = run.refresh ? run.base : (parent?.candidate ?? run.base)
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      await candidate(p, run, parent, start, signal, builder, image)
    } catch (error) {
      if (attempt && advisory(run) && !signal.aborted) {
        // The repair produced nothing usable. Deliver what it started from.
        await phase?.(undefined)
        run.checks = reviewWithWarning(p, run, dir, Infinity, Error(run.repairReason))
        delete run.repairReason
        return new Map()
      }
      if (
        attempt &&
        run.repairReason &&
        error instanceof Error &&
        (error instanceof Answered || error.message === 'No new changes were produced.')
      )
        throw Error('Repair left the failure unchanged. ' + run.repairReason)
      throw error
    }
    if (attempt) await phase?.(undefined)
    if (attempt === 0) await phase?.('verifying')
    if (!rehearse) await phase?.('checkpoint')
    const since = Date.now()
    try {
      const timings: DemoTimings = new Map()
      const checks = await check(deadline, p, run, dir, signal, planning, host, timings)
      signal.throwIfAborted()
      delete run.repairReason
      if (!run.requirements?.[0]?.manual) delete run.requirements
      run.checks = checks
      return timings
    } catch (error) {
      signal.throwIfAborted()
      const message = (error as Error).message
      if (
        !layered(run, 'repair') ||
        (!planning && run.proof?.kind !== 'browser') ||
        rehearse ||
        attempt ||
        !(error instanceof DemoError || message.startsWith('after verification failed.')) ||
        (error instanceof DemoError && error.planFailure)
      ) {
        if (!advisory(run)) throw error
        delete run.repairReason
        run.checks = reviewWithWarning(p, run, dir, since, error)
        return new Map()
      }
      // Only code gets a repair. Keep the approved regression steps and the
      // original acceptance criteria fixed, including failed assertions.
      if (run.autoEffort) run.effort = 'high'
      run.repaired = true
      await phase?.('repair')
      start = run.candidate!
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
