import { visualSheet } from './providers/visual.ts'
import { assessVisual, visualPacket, type VisualReview } from './visual.ts'
import type { Builder } from './builder.ts'
import type { Run } from '../src/model.ts'
import type { DemoTimings } from './verify.ts'

export async function localVisual(
  run: Run,
  dir: string,
  timings: DemoTimings,
  adapter: Builder,
  signal: AbortSignal,
): Promise<VisualReview> {
  let captured = false
  try {
    const sheet = await visualSheet(
      dir,
      run,
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      timings,
    )
    captured = true

    if (!adapter.review) throw new Error('Unsupported visual reviewer')
    const edits = await adapter.review(visualPacket(run, sheet.image), signal, sheet.code)
    signal.throwIfAborted()
    return assessVisual(edits, sheet.code)
  } catch {
    return {
      status: 'unavailable',
      reason: signal.aborted ? 'timeout' : captured ? 'provider' : 'capture',
    }
  }
}
