import { z } from 'zod'
import { progress } from '../src/autopilot.ts'
import {
  autopilotModes,
  projectVersion,
  repoNames,
  type State,
  type Autopilot,
} from '../src/model.ts'
import { localPin } from './git.ts'
import { connected } from './projects.ts'
import { lookup, sha, prepareReview, startReview } from './reviews.ts'

const task = z.string().trim().min(1).max(512)
export const pilotOptions = z.strictObject({
  mode: z.enum(autopilotModes).optional(),
  limit: z.number().int().positive().optional(),
  until: z.number().int().positive().max(8640000000000000).optional(),
  continuous: z.boolean().optional(),
})
export const control = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    goal: z.string().trim().max(512).optional(),
    project: z.string().min(1),
    repository: z.string().min(1),
    ...pilotOptions.shape,
  }),
  z.strictObject({
    action: z.literal('choose'),
    id: z.uuid(),
    goal: task,
    reason: task,
  }),
  z.strictObject({
    action: z.literal('next'),
    review: z.uuid(),
    suggestions: z.array(task).min(1).max(3),
  }),
  z.strictObject({ action: z.literal('status'), id: z.uuid() }),
  z.strictObject({ action: z.literal('stop'), id: z.uuid(), reason: task.optional() }),
])

function autopilot(state: State, id: string) {
  const pilot = state.autopilots?.find((p) => p.id === id)
  if (!pilot) throw Error('Unknown Autopilot session.')
  return pilot
}

function requirePhase(state: State, pilot: Autopilot, phase: 'choose' | 'build' | 'recommend') {
  const current = progress(state, pilot)
  if (current.reason) throw Error('Autopilot stopped. ' + current.reason + '.')
  if (current.phase !== phase)
    throw Error('Check Autopilot status. Current step is ' + current.phase + '.')
  return current
}

const moved = 'The release branch moved outside Autopilot. Start from the new base'

// Only approvals from this sequence are expected to move the release branch.
// Check on agent contact, never on a background schedule or a feed refresh.
function currentPins(state: State, pilot: Autopilot, head?: string) {
  const released = state.runs.find(
    (r) => r.autopilot?.id === pilot.id && r.status === 'approved',
  )?.candidate
  const repos = repoNames(connected(state, pilot.project))
  const pins = repos.map((r) => localPin(r, r.id === pilot.repository ? head : undefined))
  for (const [i, r] of repos.entries()) {
    const expected = r.id === pilot.repository && released ? released : pilot.bases[r.id]
    if (pins[i].base !== expected) return
  }
  return pins
}

export function controlAutopilot(state: State, input: z.infer<typeof control>): Autopilot {
  if (input.action === 'start') {
    const { project, repository, goal, limit, until, continuous } = input
    if (!until && !limit && !continuous)
      throw Error('Choose a change limit, a stop time or explicitly run until stopped.')
    if (continuous && (until || limit)) throw Error('Continuous mode cannot have a limit.')
    if (until && until <= Date.now()) throw Error('Choose a stop time in the future.')
    const p = connected(state, project)
    const repos = repoNames(p)
    if (!repos.some((r) => r.id === repository && !r.readOnly))
      throw Error('Choose a writable repository in the connected project.')
    const existing = state.autopilots?.find(
      (a) => a.project === project && !progress(state, a).reason,
    )
    if (existing)
      throw Error('Autopilot is already active. Check slopworks autopilot status ' + existing.id)
    const bases = Object.fromEntries(repos.map((r) => [r.id, localPin(r).base]))
    const pilot = {
      id: crypto.randomUUID(),
      project,
      repository,
      mode: input.mode ?? 'focused',
      goal: goal ?? '',
      limit,
      until,
      bases,
      started: Date.now(),
      profileVersion: projectVersion(p),
    }
    state.autopilots ??= []
    state.autopilots.unshift(pilot)
    return pilot
  }
  if (input.action === 'choose') {
    const pilot = autopilot(state, input.id)
    if (pilot.goal === input.goal && pilot.selectionReason === input.reason) return pilot
    requirePhase(state, pilot, 'choose')
    if (!currentPins(state, pilot)) {
      pilot.stopped = moved
      return pilot
    }
    requirePhase(state, pilot, 'choose')
    pilot.goal = input.goal
    pilot.selectionReason = input.reason
    return pilot
  }
  if (input.action === 'status') {
    const pilot = autopilot(state, input.id)
    if (!progress(state, pilot).reason && !currentPins(state, pilot)) pilot.stopped = moved
    return pilot
  }
  if (input.action === 'stop') {
    const pilot = autopilot(state, input.id)
    pilot.stopped ??= progress(state, pilot).reason ?? input.reason ?? 'Stopped by user'
    return pilot
  }
  const last = lookup(state, input.review)
  const step = last.autopilot
  if (!step) throw Error('Choose an Autopilot review.')
  const pilot = autopilot(state, step.id)
  if (step.suggestions && JSON.stringify(step.suggestions) === JSON.stringify(input.suggestions))
    return pilot
  const current = requirePhase(state, pilot, 'recommend')
  if (current.latest !== last.id) throw Error('Recommend tasks for the latest review.')
  if (!currentPins(state, pilot)) {
    pilot.stopped = moved
    return pilot
  }
  requirePhase(state, pilot, 'recommend')
  const used = new Set(
    state.runs.filter((r) => r.autopilot?.id === pilot.id).map((r) => r.goal.toLowerCase()),
  )
  for (const title of input.suggestions) {
    if (used.has(title.toLowerCase()))
      throw Error('Recommend distinct tasks that have not already been built.')
    used.add(title.toLowerCase())
  }
  step.suggestions = input.suggestions
  return pilot
}

const proposal = z.strictObject({ project: z.string(), repository: z.string(), head: sha })

// Accept exactly one new commit range at a time. Only the server chooses its
// base. For a linked project the other repositories stay pinned throughout.
export function pushAutopilot(state: State, id: string, raw: unknown) {
  const pilot = autopilot(state, id)
  const { project, repository, head } = proposal.parse(raw)
  if (project !== pilot.project || repository !== pilot.repository)
    throw Error('Use the worktree that started Autopilot.')
  const runs = state.runs.filter((r) => r.autopilot?.id === id)
  const retry = runs.find(
    (r) => r.candidate === head || r.repositories?.some((rev) => rev.candidate === head),
  )
  if (retry) return { run: retry, created: false }
  const p = connected(state, project)
  const { base, latest, task } = requirePhase(state, pilot, 'build')
  if (head === base) throw Error('Commit the Autopilot task before submitting it.')
  const pins = currentPins(state, pilot, head)
  if (!pins) throw Error(moved + '.')
  const target = pins.find((pin) => pin.candidate)
  if (!target) throw Error('The Autopilot repository is no longer available.')
  target.base = base
  // Recheck the deadline after reading Git, before accepting any work.
  requirePhase(state, pilot, 'build')
  const request = prepareReview(state, {
    project,
    goal: task,
    ...(p.linked?.length ? { heads: { [repository]: head } } : { head }),
  })
  const result = startReview(state, request, pins)
  if (!result.created) throw Error('This commit is already in another review.')
  result.run.autopilot = { id, step: runs.length + 1, previous: latest }
  return result
}
