import { jobRuns } from './schedule.ts'
import type { Run } from '../src/model.ts'
import { sheetSchema, visualPacket, type VisualReview } from '../server/visual.ts'
import type { Records } from './database.ts'
import { digest, machineFor, randomToken } from './personal.ts'

export type VisualTask = Records['visualTasks'][number]
export function finishVisual(state: Records, task: VisualTask, result: VisualReview) {
  state.visualTasks = state.visualTasks.filter((t) => t.id !== task.id)
  const run = jobRuns(state).find((r) => r.id === task.run)
  if (run?.visual?.status !== 'pending') return
  run.visual = result
  const session = run.sessions?.find((s) => s.task === task.id)
  if (session) session.status = result.status === 'complete' ? 'complete' : 'failed'
}

// Independent of build/publish jobs. No credential here can reach the
// workspace, change the candidate or submit a verification result.
export async function prepareVisual(
  state: Records,
  media: { put(key: string, data: string): Promise<unknown> },
  run: Run,
  input: unknown,
) {
  if (!run.reviewer) return
  const parsed = sheetSchema.safeParse(input)
  if (!parsed.success) {
    run.visual = { status: 'unavailable', reason: 'capture' }
    return
  }
  try {
    const machine = run.reviewer.machine
    if (machine !== 'routine') machineFor(state, run.reviewer)
    const id = crypto.randomUUID()
    const secret = machine === 'routine' ? randomToken() : undefined
    const { code, image } = parsed.data
    await media.put('handoffs/' + id + '/input', JSON.stringify(visualPacket(run, image)))
    state.visualTasks.push({
      id,
      machine,
      run: run.id,
      deadline: Date.now() + 180000,
      code,
      digest: secret ? await digest(secret) : undefined,
    })
    ;(run.usage ??= { calls: 0 }).calls++
    run.visual = { status: 'pending' }
    if (secret) {
      run.sessions ??= []
      run.sessions.push({ task: id, stage: 'visual', status: 'waiting' })
      return { id, secret }
    }
  } catch {
    run.visual = { status: 'unavailable', reason: 'provider' }
  }
}
