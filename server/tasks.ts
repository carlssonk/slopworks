import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  agentNames,
  busy,
  repoNames,
  taskBusy,
  terminalEnabled,
  type Agent,
  type Run,
  type Task,
  type TaskMessage,
} from '../src/model.ts'
import { progress } from '../src/autopilot.ts'
import { installedAgents, type AgentBinaries } from './agent.ts'
import { decision } from './decision.ts'
import { errorText } from './reviews.ts'
import { buildTurn, discardWorkspace, target } from './task-turn.ts'
import type { Store } from './store.ts'

const text = z.string().trim().min(1).max(32000)
const requestId = z.uuid().optional()
const image = z
  .string()
  .max(5_000_000)
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/)
  .optional()

function saveImage(dir: string, url: string, feedback = false) {
  const bytes = Buffer.from(url.split(',')[1], 'base64')
  if (
    bytes.length < 33 ||
    bytes.readUInt32BE(0) !== 0x89504e47 ||
    bytes.readUInt32BE(4) !== 0x0d0a1a0a ||
    bytes.toString('ascii', 12, 16) !== 'IHDR' ||
    !bytes.readUInt32BE(16) ||
    !bytes.readUInt32BE(20) ||
    bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 16_000_000
  )
    throw Error('Choose a valid PNG screenshot up to 16 megapixels.')
  const name = (feedback ? 'feedback-' : 'reference-') + crypto.randomUUID() + '.png'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, name), bytes, { flag: 'wx', mode: 0o600 })
  return name
}
const start = z.strictObject({
  requestId,
  project: z.string().min(1),
  repository: z.string().min(1).optional(),
  agent: z.enum(['codex', 'claude']),
  terminal: z.boolean().optional(),
  text,
  review: z.uuid().optional(),
  region: decision.shape.region,
  moment: decision.shape.moment,
  image,
  autopilot: z
    .strictObject({
      limit: z.number().int().positive().optional(),
      until: z.number().int().positive().optional(),
      continuous: z.boolean().optional(),
    })
    .optional(),
})
const update = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('reply'), text, requestId, image }),
  z.strictObject({ action: z.literal('retry') }),
  z.strictObject({ action: z.literal('stop') }),
])
export type Alert = { kind: 'review' | 'question' | 'answer' | 'failure'; id: string }

function add(t: Task, role: TaskMessage['role'], text: string, extra?: Partial<TaskMessage>) {
  t.updated = Date.now()
  t.messages.push({ role, text, time: t.updated, ...extra })
}

export class Tasks {
  private active = new Map<string, AbortController>()
  private running = new Set<Promise<void>>()
  private suggestions = new Map<string, string[]>()
  private deadlines = new Map<string, ReturnType<typeof setTimeout>>()
  constructor(
    private store: Store,
    private binaries: AgentBinaries = installedAgents(),
    private notify: (alert: Alert) => void = () => {},
  ) {
    store.onReview = (run, event) => {
      if (event === 'verified' || event === 'cancel') this.verified(run)
      this.reconcile()
    }
    for (const t of this.all) {
      delete t.activity
      if (taskBusy(t)) {
        discardWorkspace(store, t)
        this.fail(t, 'Slopworks restarted during this task. Retry to start a fresh copy.')
      } else if (t.status === 'question') this.deadline(t)
    }
    this.reconcile()
  }
  get agents() {
    return (Object.keys(agentNames) as Agent[]).filter((a) => this.binaries[a])
  }
  private get all() {
    return this.store.state.tasks ?? []
  }
  private pilot(t: Task) {
    const p = this.store.state.autopilots?.find((p) => p.id === t.autopilot)
    return p && progress(this.store.state, p)
  }
  private endPilot(t: Task, reason: string) {
    const pilot = this.pilot(t)
    if (pilot && !pilot.reason) this.store.autopilot({ action: 'stop', id: pilot.id, reason })
    clearTimeout(this.deadlines.get(t.id))
    this.deadlines.delete(t.id)
    this.suggestions.delete(t.id)
  }
  private deadline(t: Task) {
    const pilot = this.pilot(t)
    if (!pilot?.until || pilot.reason || this.deadlines.has(t.id)) return
    const timeout = setTimeout(
      () => {
        this.deadlines.delete(t.id)
        this.reconcile()
        this.deadline(t)
      },
      Math.min(pilot.until - Date.now(), 2_147_483_647),
    )
    timeout.unref()
    this.deadlines.set(t.id, timeout)
  }
  reconcile() {
    for (const t of this.all) {
      if (!t.autopilot || (t.status !== 'working' && t.status !== 'question')) continue
      const reason = this.pilot(t)?.reason
      if (reason) this.stop(t, reason)
    }
  }
  private check(t: Task) {
    if (t.terminal && !terminalEnabled(this.store.state, this.store.project(t.project)))
      throw Error('Enable Terminal for this project in Agent setup on the Mac.')
    if (!this.binaries[t.agent])
      throw Error('Install and sign in to ' + agentNames[t.agent] + ' on the Mac first.')
    if (taskBusy(t) || this.active.has(t.id)) throw Error('This task is already running.')
    if (this.all.some((other) => other.project === t.project && taskBusy(other)))
      throw Error('A task is already running in this project.')
    if (this.active.size >= 2)
      throw Error('Two agents are already running. Wait for one to finish.')
    target(this.store, t, this.pilot(t)?.reason ? undefined : this.pilot(t))
  }

  start(raw: unknown) {
    const input = start.parse(raw)
    // A mobile client may lose the response after starting a paid turn.
    // Replaying the same request must return the original conversation.
    if (input.requestId) {
      const seen = this.all.find(
        (t) =>
          t.project === input.project && t.messages.some((m) => m.requestId === input.requestId),
      )
      if (seen) return seen
    }
    const p = this.store.project(input.project)
    const previous = input.review ? this.store.run(input.review) : undefined
    if (previous && (previous.project !== p.id || previous.status !== 'review' || input.autopilot))
      throw Error('Choose an open review in this project.')
    if (!previous && (input.region || input.moment)) throw Error('Choose a review to mark.')
    if (previous && input.image && !input.region && !input.moment)
      throw Error('Select a region or frame first.')
    const existing =
      previous?.task && this.all.find((t) => t.id === previous.task && t.review === previous.id)
    const repo =
      input.repository ??
      previous?.repositories?.find((r) => r.candidate)?.id ??
      repoNames(p).find((r) => !r.readOnly)?.id
    if (!repo) throw Error('Choose a writable repository.')
    const task: Task = existing || {
      id: crypto.randomUUID(),
      project: p.id,
      repository: repo,
      agent: input.agent,
      terminal: input.terminal ?? terminalEnabled(this.store.state, p),
      title: previous?.goal ?? input.text.slice(0, 512),
      status: 'answered',
      updated: Date.now(),
      messages: [],
      review: previous?.id,
    }
    if (existing && input.terminal !== undefined && !!task.terminal !== input.terminal)
      throw Error('Continue with this review’s original task mode.')
    if (existing && (task.agent !== input.agent || (input.repository && task.repository !== repo)))
      throw Error('Continue with this review’s original agent and repository.')
    this.check(task)
    const { region, moment } = input
    let attachment: string | undefined
    if (previous) {
      decision.parse({ action: 'feedback', reason: input.text, region, moment })
      if (input.image) attachment = saveImage(join(this.store.dir, previous.id), input.image, true)
      this.store.decide(previous.id, { action: 'feedback', reason: input.text, region, moment })
      previous.task = task.id
    } else if (input.image) attachment = saveImage(join(this.store.dir, task.id), input.image)
    if (input.autopilot) {
      task.autopilot = this.store.autopilot({
        action: 'start',
        project: p.id,
        repository: repo,
        goal: task.title,
        ...input.autopilot,
      }).id
    } else delete task.autopilot
    if (!existing) (this.store.state.tasks ??= []).unshift(task)
    add(task, 'user', input.text, {
      requestId: input.requestId,
      review: previous?.id,
      region,
      moment,
      attachment,
    })
    this.launch(task)
    return task
  }
  update(id: string, raw: unknown) {
    const t = this.all.find((item) => item.id === id)
    if (!t) throw Error('Unknown task.')
    const input = update.parse(raw)
    if (
      input.action === 'reply' &&
      input.requestId &&
      t.messages.some((m) => m.requestId === input.requestId)
    )
      return t
    if (input.action === 'stop') {
      if (!taskBusy(t) && t.status !== 'question') throw Error('This task already finished.')
      if (t.pending) this.store.decide(t.pending, { action: 'cancel' })
      else this.stop(t, 'Stopped by user')
    } else {
      if (input.action === 'retry' && t.status !== 'failed' && t.status !== 'stopped')
        throw Error('There is nothing to retry.')
      this.check(t)
      if (this.pilot(t)?.reason) delete t.autopilot
      if (input.action === 'reply')
        add(t, 'user', input.text, {
          requestId: input.requestId,
          attachment: input.image && saveImage(join(this.store.dir, t.id), input.image),
        })
      else if (t.status === 'failed' && this.store.state.taskSessions?.[t.id]) {
        // A missing or expired native session must not strand the conversation.
        // Retry only on explicit request, supplying the saved task transcript.
        delete this.store.state.taskSessions[t.id]
        add(t, 'system', 'Retrying in a new CLI session with the saved conversation.')
      } else add(t, 'system', 'Retrying the last request.')
      this.launch(t)
    }
    return t
  }
  private launch(t: Task) {
    const controller = new AbortController()
    this.active.set(t.id, controller)
    t.status = 'working'
    t.updated = Date.now()
    this.store.save()
    this.deadline(t)
    const minutes = t.terminal ? 180 : 30
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(minutes * 60_000)])
    const job = buildTurn(this.store, t, this.binaries[t.agent]!, signal, this.pilot(t))
      .then(({ turn, review }) => {
        delete t.activity
        add(t, 'agent', turn.message)
        if (review) {
          // Keep the last delivered review as the conversation's parent until
          // this candidate passes verification, including across a restart.
          t.pending = review.id
          t.status = 'verifying'
          if (t.autopilot) this.suggestions.set(t.id, turn.suggestions)
          // Git validation can fail synchronously before the task is linked.
          if (!busy(review)) this.verified(review)
        } else {
          t.status = turn.kind === 'question' ? 'question' : 'answered'
          if (t.status === 'answered') this.endPilot(t, 'Agent finished without a change')
          this.notify({ kind: t.status === 'question' ? 'question' : 'answer', id: t.id })
        }
        this.store.save()
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          this.fail(
            t,
            signal.aborted
              ? 'The agent reached the ' + minutes + ' minute turn limit.'
              : errorText(error),
          )
      })
      .finally(() => {
        this.active.delete(t.id)
        this.running.delete(job)
      })
    this.running.add(job)
  }
  private verified(run: Run) {
    const t = this.all.find((t) => t.pending === run.id && t.status === 'verifying')
    if (run.status === 'review') {
      this.notify({ kind: 'review', id: run.id })
      // A revision can also come from the user's terminal. Keep its link
      // in the same conversation without starting another agent turn.
      if (!t && !run.task && run.parent) {
        const previous = this.all.find((item) => item.review === run.parent && !taskBusy(item))
        if (previous) {
          run.task = previous.id
          previous.review = run.id
          previous.status = 'review'
          add(previous, 'system', 'Ready for review', { review: run.id })
          this.store.save()
        }
      }
    }
    if (!t) return
    if (run.status !== 'review') {
      if (run.status === 'cancelled') this.stop(t, 'Verification cancelled')
      else this.fail(t, run.error || 'Verification failed.')
      return
    }
    delete t.pending
    t.review = run.id
    t.status = 'review'
    add(t, 'system', 'Ready for review', { review: run.id })
    const suggestions = this.suggestions.get(t.id)
    this.suggestions.delete(t.id)
    try {
      const current = this.pilot(t)
      if (current) {
        if (!current.reason && suggestions?.length) {
          const next = this.store.autopilot({ action: 'next', review: run.id, suggestions })
          if (next.phase === 'build' && next.task) {
            add(t, 'system', 'Next change · ' + next.task)
            this.launch(t)
            return
          }
        }
        const reason = this.pilot(t)?.reason ?? 'No further changes suggested'
        this.endPilot(t, reason)
        add(t, 'system', reason)
      }
      this.store.save()
    } catch (error) {
      this.fail(t, errorText(error))
    }
  }
  private fail(t: Task, reason: string) {
    delete t.activity
    this.endPilot(t, 'Task interrupted')
    delete t.pending
    t.status = 'failed'
    add(t, 'system', reason)
    this.store.save()
    this.notify({ kind: 'failure', id: t.id })
  }
  private stop(t: Task, reason: string) {
    if (t.status === 'question') discardWorkspace(this.store, t)
    delete t.activity
    this.endPilot(t, reason)
    this.active.get(t.id)?.abort()
    delete t.pending
    t.status = 'stopped'
    add(t, 'system', reason)
    this.store.save()
  }
  shutdown() {
    for (const c of this.active.values()) c.abort()
    for (const timer of this.deadlines.values()) clearTimeout(timer)
    return Promise.allSettled(this.running).then(() => {})
  }
}
