import { statSync } from 'node:fs'
import { join } from 'node:path'
import { advisory } from '../src/layers.ts'
import { viewsFor, type Project, type Run } from '../src/model.ts'
import { checksLabel, hasMedia, hasVideo } from '../src/verification.ts'
import { createReport, recorder } from './evidence.ts'
import { verify } from './verify.ts'

type Args = Parameters<typeof verify>
const deliveryTime = 25000

// Only offer captures written by this attempt. The folder can also contain a
// parent's screenshot or files from before a repair.
function captured(run: Run, dir: string, since: number) {
  return viewsFor(run.recording?.kind).every((view) =>
    ['before', 'after'].every((side) =>
      (hasVideo(run) ? ['png', 'webm'] : ['png']).every((type) => {
        const file = statSync(join(dir, view + '-' + side + '.' + type), { throwIfNoEntry: false })
        return !!file?.size && file.mtimeMs >= since
      }),
    ),
  )
}

// Keep a finished change reviewable when Slopworks could not complete its
// checks. The failure stays in the evidence and in the approval dialog.
export function reviewWithWarning(
  p: Project,
  run: Run,
  dir: string,
  since: number,
  error: unknown,
) {
  const report = (run.verification ??= createReport(p, run))
  const message = (error as Error).message.trim().slice(-1200) || 'The checks stopped.'
  // The original can fail on its own. That says nothing about the change.
  const original = message.startsWith('before verification failed.')
  if (original)
    recorder(report, 'before')('Slopworks', checksLabel, { status: 'failed', detail: message })
  recorder(report, 'after')('Slopworks', checksLabel, {
    status: original ? 'unavailable' : 'failed',
    detail: original ? 'Not checked because the original did not pass.' : message,
  })
  if (hasMedia(run) && !captured(run, dir, since)) report.media = 'none'
  // An unfinished demo proves nothing about its goals.
  delete run.feature
  return [
    original
      ? 'Checks did not run on this change because the original did not pass them'
      : 'Checks did not pass on this change',
  ]
}

// Verify within the time left for the task, reserving enough to deliver it.
export async function check(deadline: number | undefined, ...args: Args) {
  const [, run, , signal] = args
  // Never attribute an earlier attempt's results to this one.
  delete run.verification
  if (!advisory(run) || !deadline) return verify(...args)
  const remaining = deadline - Date.now() - deliveryTime
  if (remaining < 5000) throw Error('No time was left to check this change.')
  const limit = AbortSignal.timeout(remaining)
  args[3] = AbortSignal.any([signal, limit])
  try {
    return await verify(...args)
  } catch (error) {
    signal.throwIfAborted()
    if (limit.aborted) throw Error('The checks ran out of time.')
    throw error
  }
}
