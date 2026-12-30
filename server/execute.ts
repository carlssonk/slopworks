import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { needsChallenge } from '../src/effort.ts'
import { layered } from '../src/layers.ts'
import type { Project, Run } from '../src/model.ts'
import { hasMedia } from '../src/verification.ts'
import { publishCapture, retainCapture } from './captures.ts'
import { captureAgentScene } from './agent-scene.ts'
import { challenge } from './objective.ts'
import { produce } from './pipeline.ts'
import { produceLinked } from './multi.ts'
import type { Builder } from './builder.ts'
import { extractMoment } from './providers/moment.ts'
import { visualSheet } from './providers/visual.ts'
import type { WebHost } from './providers/browser.ts'
import { observedProject } from './verify.ts'

type Step = Run['phase'] | 'verifying' | 'checkpoint'
type Execution = {
  project: Project
  run: Run
  parent?: Run
  dir: string
  signal: AbortSignal
  deadline: number
  builder: Builder
  original?: string
  artifact: (name: string) => Promise<string>
  transition: (step: Step, previous: Run['phase']) => Promise<void>
  host?: WebHost
  linked?: Parameters<typeof produceLinked>[8]
  check?: () => void
}

// Optional context must not prevent an owner from asking how to fix a broken
// checkout. Mandatory preflight still runs before implementation.
export async function optionalObservation(
  project: Project,
  base: string,
  signal: AbortSignal,
  host?: WebHost,
) {
  try {
    return await observedProject(project, base, signal, host)
  } catch {
    signal.throwIfAborted()
    return project
  }
}

async function attachment({ run, signal, dir, artifact, original }: Execution) {
  if (run.resume === 'verification') return
  if (run.visualRepair) return artifact(run.visualRepair.view + '-after.png')
  if (run.region) return artifact(run.region.device + '-after.png')
  if (run.moment) {
    mkdirSync(dir, { recursive: true })
    return extractMoment(
      await artifact(run.moment.device + '-after.webm'),
      join(dir, 'feedback.png'),
      run.moment,
      signal,
    )
  }
  return original
}

// One execution order for every runner. The adapter supplies the checkout,
// provider and durability barriers. No adapter decides which checks to skip.
export async function executeTask(input: Execution) {
  const { run, parent, signal, deadline, dir, builder, host } = input
  let p = input.project
  const image = await attachment(input)
  // Runtime output is shared only when the project setting allows it. The
  // baseline check supplies it when acceptance criteria are requested.
  if (
    (parent || !layered(run, 'criteria')) &&
    !run.autonomy &&
    !run.repositories &&
    !run.rerecord &&
    !run.refresh &&
    run.resume !== 'verification' &&
    run.provider !== 'Sample' &&
    (!run.proof || run.proof.kind === 'browser')
  )
    p = await optionalObservation(p, parent?.candidate ?? run.base, signal, host)

  const phase = async (step: Step) => {
    const previous = run.phase
    if (step === 'checkpoint') run.saved = { source: run.id, sha: run.candidate! }
    else if (step === 'verifying') {
      run.status = 'verifying'
      delete run.phase
    } else run.phase = step
    await input.transition(step, previous)
  }
  const timings = run.repositories
    ? await produceLinked(
        p,
        run,
        parent,
        dir,
        signal,
        builder,
        image,
        phase,
        input.linked,
        deadline,
      )
    : await produce(p, run, parent, dir, signal, builder, image, phase, host, deadline)
  signal.throwIfAborted()
  input.check?.()
  const review = builder.ask && needsChallenge(run)
  // Supplemental media cannot replace a failed independent check. Keep time
  // for the advisory review and final delivery even on a slow rendering host.
  if (hasMedia(run)) {
    if (deadline - Date.now() > 20000)
      run.agentCapture = run.rerecord
        ? await retainCapture(run, parent, dir, input.artifact, signal)
        : await publishCapture(run, dir, signal)
    if (!run.agentCapture && run.sceneModule) {
      const remaining = deadline - Date.now() - (review ? 30000 : 5000)
      if (remaining < 5000)
        run.checks?.push('Skipped the supplemental scene because the task time limit was near.')
      else run.agentCapture = await captureAgentScene(p, run, dir, signal, remaining, host)
    }
  }
  signal.throwIfAborted()
  input.check?.()
  if (review && builder.ask) {
    await phase('challenge')
    // A slow advisory model must not turn a verified change into a failed run.
    // Timeouts for this pass become 'unavailable'. Owner cancellation still wins.
    const ask = builder.ask
    const remaining = deadline - Date.now() - 25000
    const advisory =
      remaining > 0
        ? AbortSignal.any([signal, AbortSignal.timeout(remaining)])
        : AbortSignal.abort()
    run.challenge = await challenge(
      run,
      (prompt, _, ...args) => {
        advisory.throwIfAborted()
        return ask(prompt, advisory, ...args)
      },
      signal,
      () => {
        advisory.throwIfAborted()
        return visualSheet(
          dir,
          run,
          AbortSignal.any([advisory, AbortSignal.timeout(15000)]),
          undefined,
          true,
        )
      },
    )
    signal.throwIfAborted()
  }
  return timings
}
