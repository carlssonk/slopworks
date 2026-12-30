// Portable task policy. Adapters resolve immutable Git pins, select a builder,
// persist the returned task and dispatch work. Never start I/O from this module.
import { z } from 'zod'
import {
  atReviewLimit,
  blocksDecision,
  busy,
  canSubmit,
  viewsFor,
  type Project,
  type Run,
  type State,
  type Target,
  openAnswer,
} from '../src/model.ts'
import { hasMedia, hasVideo } from '../src/verification.ts'
import { effortRisk, type EffortMode } from '../src/effort.ts'
import { layered, layerNames, withRequired } from '../src/layers.ts'
import { objectiveGoal } from './contract.ts'
import { evidence } from './planning.ts'
import { branchStatus, pendingPublication, selection } from './links.ts'
import { afterApproval, checkDependency, dependencies, refreshFailure } from './review-queue.ts'
import { ownerProof, pinProof, rememberCheck } from './proof.ts'
import { pinPreferences } from './preferences.ts'
import { pinMemory } from './memory.ts'
import { pinVisualRepair } from './visual.ts'
import { retryContext } from './retry.ts'
import type { RetryEdit } from './decision.ts'
import type { promotion } from './backlog.ts'

export const directRequest = z.strictObject({
  project: z.string(),
  submissionId: z.uuid().optional(),
  waitFor: z.uuid().optional(),
  repositories: selection,
  version: z.string().optional(),
  defect: z.boolean().optional(),
  proof: ownerProof.optional(),
  screenshot: z.string().uuid().optional(),
  // The planning chat this task continues. Local tasks only.
  conversation: z.uuid().optional(),
  evidence: evidence.optional(),
  effort: z.enum(['auto', 'standard', 'high']).optional(),
  layers: z.array(z.enum(layerNames)).max(layerNames.length).optional(),
  recommendedHigh: z.boolean().optional(),
  contextPin: z
    .strictObject({ base: z.string().regex(/^[a-f0-9]{40}$/), version: z.string() })
    .optional(),
  goal: objectiveGoal,
  criteria: z.string().trim().max(120).default(''),
})

export function directTask(value: unknown) {
  return directRequest.parse(value)
}

export const extrasRequest = z.strictObject({
  extras: z.array(z.enum(layerNames)).max(layerNames.length),
})
// The defaults only fill in the form. Every task still states its own extras.
export function saveExtras(p: Project, value: unknown) {
  const extras = withRequired(extrasRequest.parse(value).extras)
  p.extras = extras.length ? extras : undefined
}

export function submitted(state: State, project: string, id?: string) {
  return id
    ? state.runs.find((run) => run.project === project && run.submissionId === id)
    : undefined
}

export type TaskOptions = Omit<
  z.infer<typeof directRequest>,
  'project' | 'goal' | 'criteria' | 'repositories'
> & {
  parent?: Run
  feedback?: string
  after?: string
  scheduledSession?: string
  autonomous?: {
    session: string
    requirements: NonNullable<Run['requirements']>
    preferences: boolean
  }
  proposed?: ReturnType<typeof promotion>
  visualRepair?: Run['visualRepair']
  rerecord?: boolean
  refresh?: boolean
  retry?: { run: Run; edit?: RetryEdit }
  reply?: { run: Run; text: string }
  region?: Run['region']
  moment?: Run['moment']
}
export type TaskInput = TaskOptions & Pick<Run, 'goal' | 'criteria'>
export type TaskBase = Pick<Run, 'base' | 'branch' | 'repositories'>
export type Connection = {
  provider: Run['provider']
  target?: Target
  planner: boolean
  workspace?: import('./capabilities.ts').Capabilities['workspace']
}

export function assertScope(p: Project, previous?: Run, version?: string) {
  if (version && version !== (p.version ?? p.id))
    throw Error('Project settings changed. Reopen this task.')
  if (
    previous &&
    (p.linked?.length || previous.repositories) &&
    previous.profileVersion !== (p.version ?? p.id)
  )
    throw Error('Repository permissions have changed. Start a new task.')
}

// Explore, Autopilot and promoted ideas are workflows the owner chose. A Direct
// task starts with nothing added. Replays keep the choices of the original.
function taskLayers(input: TaskInput, sample: boolean, previous?: Run) {
  if (sample || input.autonomous || input.proposed) return
  const replay =
    (input.retry && !input.retry.edit) ||
    input.reply ||
    input.refresh ||
    input.rerecord ||
    input.visualRepair
  const layers = input.layers ?? (replay ? previous?.layers : (previous?.layers ?? []))
  // Recording a demo needs a plan. So does reproducing a defect, unless the
  // owner already described the interaction to check.
  return layers && withRequired(layers, !!input.rerecord || (input.defect === true && !input.proof))
}

export function createTask(
  state: State,
  p: Project,
  pin: TaskBase,
  connection: Connection,
  input: TaskInput,
): Run {
  const { base, branch, repositories } = pin
  const {
    goal,
    criteria,
    parent,
    feedback,
    retry,
    reply,
    autonomous,
    scheduledSession,
    waitFor,
    contextPin,
    screenshot,
    proof,
    region,
    moment,
    proposed,
    visualRepair,
    refresh,
    rerecord,
  } = input
  const project = p.id
  const previous = retry?.run ?? reply?.run ?? parent
  const sample = connection.provider === 'Sample'
  assertScope(p, previous, input.version)
  if (repositories && (rerecord || visualRepair || screenshot || proof))
    throw Error('This action requires a single repository.')
  if (contextPin && (base !== contextPin.base || (p.version ?? p.id) !== contextPin.version))
    throw Error('Project changed. Refresh the project context.')
  if (waitFor && (screenshot || contextPin))
    throw Error('Screenshots and version-specific context require an independent task.')
  const context = retry
    ? retryContext(state.runs, retry.run, p, base, branch, retry.edit, repositories)
    : undefined
  if (
    retry &&
    !retry.edit &&
    !refresh &&
    !rerecord &&
    retry.run.provider !== 'Sample' &&
    (retry.run.provider !== connection.provider ||
      retry.run.target?.machine !== connection.target?.machine)
  )
    throw Error('Builder changed. Use Edit & retry with the current builder.')
  if (
    !canSubmit(state, p) ||
    ((parent || retry || autonomous || scheduledSession || proposed) &&
      state.runs.some((r) => r.project === project && busy(r) && !r.waitFor))
  )
    throw Error('This project is busy. Finish its current run first.')
  if (atReviewLimit(state, project, parent?.id))
    throw Error('Finish an open review for this project first.')
  if (parent) {
    if (parent.project !== project || parent.status !== 'review' || parent.branch !== branch)
      throw Error('Review no longer current. Start a fresh task.')
    const status = repositories && branchStatus(parent, repositories)
    if (status?.applied) throw Error('Finish publication before changing this review.')
    const changed = status ? !!status.changed.length : base !== parent.base
    if (
      refresh &&
      (!parent.checks?.length ||
        !parent.candidate ||
        !changed ||
        (!status && base === parent.candidate) ||
        region ||
        moment)
    )
      throw Error('No branch update is available for this review.')
    if (!refresh && changed) throw Error('Branch changed. Open Approve to update this review.')
    if (
      rerecord &&
      (!parent.checks?.length ||
        !parent.candidate ||
        p.runner?.kind !== 'browser' ||
        refresh ||
        region ||
        moment)
    )
      throw Error('Cannot record this revision.')
  } else if (refresh || rerecord || visualRepair) throw Error('Missing original review.')
  checkSelection(parent, feedback, region, moment)
  if (
    screenshot &&
    (autonomous || scheduledSession || sample || parent || retry || !connection.planner)
  )
    throw Error('Screenshots require a new Direct task.')

  const run: Run = {
    id: crypto.randomUUID(),
    submissionId: input.submissionId,
    time: Date.now(),
    project,
    branch,
    base,
    repositories,
    profileVersion: p.version ?? p.id,
    status: 'queued',
    timeout: state.timeout,
    waitFor,
    afterApproval: input.after,
    dependsOn: dependencies(state, project, branch, base),
    goal,
    criteria,
    feedback,
    region,
    moment,
    refresh,
    rerecord,
    visualRepair,
    parent: parent?.id,
    revision: parent ? parent.revision + 1 : 1,
    provider: (refresh || rerecord) && parent ? parent.provider : connection.provider,
    target: refresh ? undefined : connection.target,
    recording: p.runner
      ? { kind: p.runner.kind, seed: p.runner.kind === 'game' ? p.runner.seed : undefined }
      : undefined,
    requirements: visualRepair ? parent?.feature?.requirements : undefined,
    ...proposed,
    ...context,
    ...(reply && replyContext(state.runs, reply.run, reply.text)),
    layers: taskLayers(input, sample, previous),
  }
  if (p.repository) {
    if (!refresh && !rerecord && run.resume !== 'verification' && connection.workspace === 'files')
      throw Error(
        'This project requires repository access. Select Codex or Claude Code with a native checkout, or update your paired runner.',
      )
    run.repository = true
  }
  if (!refresh && !rerecord && run.resume !== 'verification' && connection.workspace === 'native')
    run.native = true
  if (refresh || rerecord) run.native = parent?.native
  checkDependency(state, run)

  if (!layered(run, 'guidance')) delete run.preferences
  else if (!autonomous || autonomous.preferences) {
    pinMemory(
      state,
      run,
      retry && !retry.edit ? retry.run : refresh || rerecord || visualRepair ? parent : undefined,
    )
    pinPreferences(state, run)
  }
  if (autonomous) {
    run.autonomy = autonomous.session
    run.requirements = autonomous.requirements
    if (run.requirements.some((r) => r.interactive)) run.defect = input.defect
  } else if (scheduledSession) run.autonomy = scheduledSession
  else if (!sample && !refresh && p.runner?.kind !== 'cli') {
    run.reviewer = state.reviewer
    run.localReviewer = state.localReviewer
    if (!repositories) pinVisualRepair(state, run)
  }

  // Never send an old crash report to a new builder or an edited retry.
  const prior = retry?.edit ? undefined : previous
  if (!autonomous && !sample) {
    if (input.evidence) run.evidence = input.evidence
    else if (prior?.provider === run.provider && prior.target?.machine === run.target?.machine)
      run.evidence = prior.evidence
    // An earlier automatic choice belongs to the workflow it was made for.
    const inherited = run.layers && !previous?.layers ? undefined : previous
    const policy =
      input.effort ?? (inherited?.autoEffort ? 'auto' : retry?.edit ? undefined : inherited?.effort)
    applyEffort(run, policy, input.recommendedHigh ?? prior?.autoEffort?.recommended)
    if (run.saved && prior?.autoEffort?.replanned && run.autoEffort) run.autoEffort.replanned = true
    if (
      p.runner?.kind === 'browser' &&
      (connection.planner || proof?.kind === 'browser' || prior?.proof?.kind === 'browser')
    )
      run.defect =
        input.defect ??
        (layered(run, 'criteria') || proof || prior?.proof ? prior?.defect : undefined)
    else if (input.defect) throw Error('Reproduction needs a browser project and a planner.')
    if (
      !connection.planner &&
      (run.layers
        ? layered(run, 'criteria') || layered(run, 'challenge')
        : run.autoEffort || run.effort === 'high')
    )
      throw Error('Independent review needs a planning connection.')
  }
  pinProof(p, run, proof ?? prior?.proof)
  return run
}

function applyEffort(run: Run, policy: EffortMode | undefined, recommended?: boolean) {
  if (policy === 'auto' && !run.refresh && !run.rerecord) {
    const risk = effortRisk([run.goal, run.criteria, run.feedback].join('\n'), recommended)
    run.autoEffort = { risk, recommended }
    run.effort = risk || run.repaired ? 'high' : 'standard'
  } else if (policy !== 'auto') run.effort = policy
}

export function retryInput(run: Run, parent: Run | undefined, edit?: RetryEdit): TaskInput {
  if (run.autonomy) throw Error('Start a new session or create a Direct task.')
  return {
    goal: run.goal,
    criteria: run.criteria,
    parent,
    feedback: run.feedback,
    region: run.region,
    moment: run.moment,
    refresh: run.refresh,
    rerecord: run.rerecord,
    retry: { run, edit },
  }
}

function checkSelection(
  parent: Run | undefined,
  feedback?: string,
  region?: Run['region'],
  moment?: Run['moment'],
) {
  const mark = region ?? moment
  if (
    mark &&
    (!parent?.checks?.length ||
      !parent.candidate ||
      !feedback ||
      !hasMedia(parent) ||
      !viewsFor(parent.recording?.kind).includes(mark.device) ||
      (moment && (!hasVideo(parent) || region)))
  )
    throw Error('Choose a single screenshot or recording on a verified revision.')
}

// This guard also applies to dismiss, cancel and retry, which do not create a revision.
export function checkFeedback(action: string, region?: Run['region'], moment?: Run['moment']) {
  if ((region || moment) && action !== 'redirect')
    throw Error('Only redirects can include a selection.')
}

export function revisionInput(
  parent: Run,
  action: 'redirect' | 'refresh' | 'rerecord',
  reason: string,
  region?: Run['region'],
  moment?: Run['moment'],
): TaskInput {
  if (action === 'redirect' && !reason) throw Error('A reason is required.')
  return {
    parent,
    goal: parent.goal,
    criteria: parent.criteria,
    region,
    moment,
    feedback: action === 'redirect' ? reason : action === 'rerecord' ? parent.feedback : undefined,
    refresh: action === 'refresh',
    rerecord: action === 'rerecord',
  }
}

export function checkReview(state: State, run: Run, action: string, saveCheck?: boolean) {
  if (
    run.status !== 'review' ||
    state.runs.some((r) => r.project === run.project && blocksDecision(r, action))
  )
    throw Error('This review is not available.')
  if (pendingPublication(run) && action !== 'approve')
    throw Error('Finish publishing this partially applied linked review first.')
  if (run.repositories && (saveCheck || action === 'rerecord'))
    throw Error('This action is unavailable for a linked review.')
}
export function recordReviewTime(run: Run, reviewMs?: number) {
  if (reviewMs) run.reviewMs = (run.reviewMs ?? 0) + reviewMs
}

function completeAttempt(run: Run) {
  delete run.phase
  delete run.repairReason
  if (run.status !== 'failed' && run.status !== 'answered' && !run.requirements?.[0]?.manual)
    delete run.requirements
  run.endedAt = Date.now()
}

export function interrupted(
  state: State,
  run: Run,
  status: 'failed' | 'cancelled',
  message: string,
) {
  run.status = status
  run.error = message
  completeAttempt(run)
  refreshFailure(state, run)
}

// The run ended with a message for the owner instead of a change.
export function answered(run: Run, answer: string) {
  run.status = 'answered'
  run.answer = answer
  completeAttempt(run)
}

function replyContext(runs: Run[], run: Run, reply: string) {
  if (!openAnswer(run, runs)) throw Error('This question is no longer open.')
  return {
    replyTo: run.id,
    discussion: [...(run.discussion ?? []), { answer: run.answer ?? '', reply }],
    requirements: run.requirements,
    resume: run.requirements ? ('build' as const) : undefined,
  }
}

export function replyInput(run: Run, parent: Run | undefined, text: string): TaskInput {
  if (!text) throw Error('Write a reply first.')
  return {
    goal: run.goal,
    criteria: run.criteria,
    parent,
    feedback: run.feedback,
    region: run.region,
    moment: run.moment,
    reply: { run, text },
  }
}

export function delivered(run: Run, parent?: Run) {
  if (parent) parent.status = 'revised'
  run.status = 'review'
  completeAttempt(run)
  run.delivered = run.endedAt
}
export function rejectReview(run: Run, reason: string) {
  if (!reason) throw Error('A reason is required.')
  run.status = 'rejected'
  run.reason = reason
  run.decided = Date.now()
}
export function approved(state: State, p: Project, run: Run, saved = run.saveRegression) {
  run.status = 'approved'
  run.decided = Date.now()
  if (saved) rememberCheck(state, p, saved)
  delete run.saveRegression
  delete run.error
  afterApproval(state, run)
}
