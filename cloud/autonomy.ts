import { interrupted } from '../server/tasks.ts'
import { remotePins, remoteHead } from './links.ts'
import { pinned } from '../server/links.ts'
import { type Source } from './github.ts'
import type { Records } from './database.ts'
import type { Job } from './protocol.ts'
import {
  access,
  selectionReason,
  planCommand,
  reviewBudgetUsed,
  discovery,
  scheduledInput,
  selectIdea,
  type DiscoverySources,
  firstDue,
  newSession,
  reserveCall,
  scopeProject,
  type Session,
  type Plan,
} from '../server/standing.ts'
import {
  noBuildReason,
  permitted,
  autonomyTitle,
  awaitingReview,
  busy,
  type Project,
  type Run,
} from '../src/model.ts'
import { connected } from '../server/projects.ts'
import { dismissGroup } from '../server/backlog.ts'
import { machineFor } from './personal.ts'
import { enqueue, jobRuns, builderSlots } from './schedule.ts'

function message(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 400) : 'Interrupted.'
}
export function credential(state: Records, source: Source) {
  const target = state.target
  if (target?.machine === 'routine') {
    if (source.routine) return 'routine/' + source.routineId
    if (state.claudeTrigger) return 'saved/' + state.claudeTrigger.nonce
    throw Error('Claude Code Cloud is no longer connected.')
  }
  if (!target) return 'managed'
  return target.machine + '/' + target.agent
}
function connection(state: Records, source: Source, plan: Plan) {
  if (
    plan.connection !== (state.target?.agent ?? 'Cloud agent') ||
    plan.target?.machine !== state.target?.machine ||
    plan.credential !== credential(state, source)
  )
    throw Error('Saved connection changed. No fallback is allowed.')
  if (plan.target && plan.target.machine !== 'routine') machineFor(state, plan.target)
  if (plan.target?.machine === 'routine' && state.claudeProbe?.pending)
    throw Error('Claude connection test in progress.')
}
function available(state: Records, plan: Plan) {
  if (state.jobs.length >= (state.parallel ?? 1)) return false
  if (!plan.target || plan.target.machine === 'routine') return true
  const m = state.machines.find((m) => m.id === plan.target?.machine)
  return !m || builderSlots(state, m.id) < m.slots
}
export function reserved(state: Records, project: string) {
  return !!state.autonomy?.sessions.some((s) => !s.ended && s.discovery?.project === project)
}
function end(session: Session, reason: string) {
  session.ended = Date.now()
  session.reason = reason
  delete session.discovery
  delete session.building
}
function cancel(state: Records, session: Session, reason: string) {
  const work = jobRuns(state).filter((r) => r.autonomy === session.id && busy(r))
  for (const item of work) {
    interrupted(state, item, 'cancelled', reason)
    for (const record of item.sessions ?? [])
      if (['waiting', 'generating'].includes(record.status)) record.status = 'stopped'
  }
  const ids = new Set(work.map((r) => r.id))
  state.jobs = state.jobs.filter((j) => {
    if (j.role !== 'build' || !ids.has(j.run)) return true
    ;(state.discard ??= []).push(j)
    return false
  })
  const last = session.findings.at(-1)
  if (last) last.note = reason
  end(session, reason)
}

export function changePlan(state: Records, source: Source, input: unknown) {
  const cmd = planCommand(state, input)
  const data = (state.autonomy ??= { plans: [], sessions: [] })
  if (cmd.action === 'dismiss') return dismissGroup(state, cmd.id)
  if (cmd.action === 'create') {
    const settings = cmd.settings
    if (data.plans.some((p) => p.id === settings.id)) return
    const branches: Record<string, string> = {}
    for (const scope of settings.projects) {
      const p = connected(state, scope.id)
      access(p, scope, settings)
      if (!p.github || Object.hasOwn(branches, p.id))
        throw Error('Choose each hosted project once.')
      branches[p.id] = p.github.branch
    }
    const plan: Plan = {
      ...settings,
      branches,
      enabled: true,
      next: firstDue(settings, Date.now()),
      target: state.target,
      credential: credential(state, source),
    }
    connection(state, source, plan)
    data.plans.unshift(plan)
    return
  }
  const plan = data.plans.find((p) => p.id === cmd.id)
  if (!plan || plan.stopped) throw Error('Plan unavailable.')
  if (cmd.action === 'resume') {
    if (!plan.next) throw Error('This session has ended.')
    connection(state, source, plan)
    plan.enabled = true
    delete plan.pauseReason
  } else {
    plan.enabled = false
    if (cmd.action === 'stop') {
      plan.stopped = true
      delete plan.next
      for (const s of data.sessions)
        if (s.plan === plan.id && !s.ended) cancel(state, s, 'Stopped by you.')
    }
  }
}

function sessionFor(state: Records, run: Run) {
  const session = state.autonomy?.sessions.find((s) => s.id === run.autonomy)
  const plan = state.autonomy?.plans.find((p) => p.id === session?.plan)
  if (
    !session ||
    !plan ||
    session.ended ||
    plan.stopped ||
    session.deadline <= Date.now() ||
    (session.discovery?.id !== run.id && session.building !== run.id)
  )
    throw Error('This session is no longer active.')
  return { session, plan }
}
function scopeFor(state: Records, plan: Plan, id: string) {
  const p = connected(state, id)
  const scope = plan.projects.find((item) => item.id === id)
  if (!scope || !p.github || plan.branches[id] !== p.github.branch)
    throw Error('Project or branch changed. Create a new plan.')
  access(p, scope, plan)
  return scopeProject(p, plan, scope)
}
export function authorizedProject(state: Records, source: Source, run: Run) {
  if (!run.autonomy) {
    const current = connected(state, run.project)
    return run.buildProfile ?? current
  }
  const { plan } = sessionFor(state, run)
  connection(state, source, plan)
  return scopeFor(state, plan, run.project)
}
export async function checkSession(state: Records, source: Source, run: Run) {
  const { plan } = sessionFor(state, run)
  const p = authorizedProject(state, source, run)
  if (reviewBudgetUsed(state, plan)) throw Error('Pending review limit reached.')
  if ((await remoteHead(source, p, run, true)) !== run.base) throw Error('Autonomy branch changed.')
  sessionFor(state, run)
}
export function charge(state: Records, run: Run, retry: boolean) {
  if (run.autonomy) {
    const { plan, session } = sessionFor(state, run)
    if (reviewBudgetUsed(state, plan)) throw Error('Pending review limit reached.')
    reserveCall(plan, session, retry)
  }
  ;(run.usage ??= { calls: 0 }).calls++
  if (run.discovering && run.autonomy)
    sessionFor(state, run).session.findings.at(-1)!.discoveryUsage = run.usage
}

export function discoverQuery(state: Records, run: Run) {
  const { plan, session } = sessionFor(state, run)
  return { goal: plan.goal, rotation: plan.mode === 'wildcard' ? session.id : undefined }
}
export function discoveryRequest(
  state: Records,
  source: Source,
  run: Run,
  inputs: DiscoverySources,
) {
  const { plan } = sessionFor(state, run)
  const p = authorizedProject(state, source, run)
  const allowed = new Set(permitted(p))
  if (
    !run.discovering ||
    !run.autonomy ||
    !Object.keys(inputs.files).length ||
    JSON.stringify(inputs.files).length > 90000 ||
    (!p.repository && Object.keys(inputs.files).some((path) => !allowed.has(path)))
  )
    throw Error('Invalid discovery scope.')
  return discovery(state, plan, p, inputs)
}

// Check the quoted evidence against GitHub independently before a suggestion
// can become a build. At most five paths need fetching, even for large trees.
async function recheckDiscovery(
  source: Source,
  p: Project,
  run: Run,
  inputs: DiscoverySources,
  files: string[],
) {
  if (!source.files) throw Error('Project files unavailable.')
  if (!files.length) return
  const rows = run.repositories
    ? pinned(p, run)
        .filter((row) => !row.rev.readOnly)
        .map(({ repo, rev }) => ({ project: repo, base: rev.base, prefix: rev.key + '/' }))
    : [{ project: p, base: run.base, prefix: '' }]
  for (const { project, base, prefix } of rows) {
    const paths = [
      ...new Set(files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length))),
    ]
    if (!paths.length) continue
    const actual = await source.files(project, base, paths)
    for (const path of paths)
      if (!Object.hasOwn(actual, path) || actual[path] !== inputs.files[prefix + path])
        throw Error('Discovery evidence changed.')
  }
}
function eligibleRun(p: Project, base: string, goal: string, session: Session, plan: Plan): Run {
  return {
    id: crypto.randomUUID(),
    goal,
    project: p.id,
    branch: p.github!.branch,
    base,
    criteria: '',
    time: Date.now(),
    revision: 1,
    profileVersion: p.version ?? p.id,
    status: 'queued',
    target: plan.target,
    provider: plan.target?.agent ?? 'Cloud agent',
    recording: { kind: 'browser' },
    autonomy: session.id,
  }
}
export async function discovered(
  state: Records,
  source: Source,
  job: Job,
  run: Run,
  raw: string,
  inputs: DiscoverySources,
) {
  const { session, plan } = sessionFor(state, run)
  if (
    !run.discovering ||
    !run.usage?.calls ||
    job.role !== 'build' ||
    run.status !== 'building' ||
    (run.target && job.handoff !== 'ready')
  )
    throw Error('Invalid discovery assignment.')
  const p = authorizedProject(state, source, run)
  const request = discoveryRequest(state, source, run, inputs)
  const finding = session.findings.at(-1)!
  Object.assign(finding, request.parse(raw))
  await recheckDiscovery(
    source,
    p,
    run,
    inputs,
    finding.ideas.filter((i) => !i.reason).map((i) => i.file),
  )
  const selected = selectIdea(finding)
  state.jobs = state.jobs.filter((j) => j !== job)
  delete session.discovery
  if (!selected) return
  try {
    if (plan.calls - session.calls < 2) throw Error('Too few calls left to build and verify.')
    if (session.deadline <= Date.now()) throw Error('Time budget reached.')
    if (reviewBudgetUsed(state, plan) || awaitingReview(state, p.id))
      throw Error('Pending review limit reached.')
    if (state.runs.some((r) => r.project === p.id && busy(r))) throw Error('Project busy.')
    const next = enqueue(
      state,
      p,
      { base: run.base, branch: run.branch, repositories: run.repositories },
      scheduledInput(plan, session, run.profileVersion!, selected),
      source,
    )
    next.discoveryFile = selected.file
    session.objectives++
    session.building = next.id
    session.reason = 'Building in ' + p.name
    selected.reason = selectionReason(plan)
    selected.run = next.id
    finding.note = 'Building and verifying'
  } catch (error) {
    finding.note = message(error)
  }
}

async function advance(state: Records, source: Source, plan: Plan, s: Session) {
  const current = s.discovery ?? state.runs.find((r) => r.id === s.building)
  if (current && !busy(current)) {
    const last = s.findings.at(-1)!
    last.note =
      current.status === 'review'
        ? current.verification?.manual
          ? 'Project checks passed. Review the visual result manually.'
          : 'Verified and ready for review.'
        : (current.error ?? 'Interrupted.')
    delete s.discovery
    delete s.building
  }
  if (Date.now() >= s.deadline) return cancel(state, s, 'Time budget reached.')
  try {
    connection(state, source, plan)
  } catch (error) {
    return cancel(state, s, message(error))
  }
  if (current && busy(current)) {
    if (reviewBudgetUsed(state, plan)) return cancel(state, s, 'Pending review limit reached.')
    try {
      scopeFor(state, plan, current.project)
    } catch (error) {
      return cancel(state, s, message(error))
    }
    return
  }
  for (const scope of plan.projects) {
    if (s.findings.some((f) => f.project === scope.id)) continue
    if (s.objectives >= plan.objectives) return end(s, 'Objective limit reached.')
    if (s.calls >= plan.calls) return end(s, 'Provider call limit reached.')
    if (reviewBudgetUsed(state, plan)) return end(s, 'Pending review limit reached.')
    if (!available(state, plan)) {
      if (plan.when === 'now') return end(s, 'No available runner slot.')
      s.reason = 'Waiting for capacity'
      return
    }
    const finding = {
      project: scope.id,
      note: 'Looking for ideas',
      ideas: [],
      base: undefined as string | undefined,
    }
    s.findings.push(finding)
    if (
      reserved(state, scope.id) ||
      awaitingReview(state, scope.id) ||
      state.runs.some((r) => r.project === scope.id && busy(r))
    ) {
      finding.note = 'Project busy or awaiting review.'
      continue
    }
    try {
      const p = scopeFor(state, plan, scope.id)
      const repositories = await remotePins(source, p, plan.repositories)
      const head = repositories?.[0].base ?? (await source.head(p))
      if (Date.now() >= s.deadline) return end(s, 'Time budget reached.')
      finding.base = head
      if (plan.mode === 'objective') {
        const next = enqueue(
          state,
          p,
          { base: head, branch: repositories?.[0].branch ?? p.github!.branch, repositories },
          scheduledInput(plan, s, scope.version),
          source,
        )
        s.building = next.id
        s.objectives++
        s.reason = 'Building in ' + p.name
        finding.note = 'Building and verifying'
        return
      }
      s.discovery = {
        ...eligibleRun(p, head, autonomyTitle(plan)!, s, plan),
        repositories,
        discovering: true,
      }
      s.reason = 'Inspecting ' + p.name
      return
    } catch (error) {
      finding.note = message(error)
    }
  }
  const outcomes = state.runs.filter((r) => r.autonomy === s.id)
  end(
    s,
    outcomes.some((r) => r.status === 'failed')
      ? 'Finished with failed checks or builds.'
      : outcomes.length
        ? 'Finished selected projects.'
        : noBuildReason(s.findings),
  )
}

// Wake-ups, reservation and the next local-time start are committed with the
// job in one guarded D1 write. No provider is contacted until that write wins.
export async function advanceSessions(state: Records, source: Source, wake = false) {
  const data = state.autonomy
  if (!data) return false
  let changed = false
  for (const plan of data.plans.slice().reverse()) {
    let s = data.sessions.find((s) => s.plan === plan.id && !s.ended)
    if (!s && wake && plan.enabled && plan.next !== undefined && plan.next <= Date.now()) {
      s = newSession(plan, Date.now())
      data.sessions.unshift(s)
      changed = true
      if (s.deadline <= Date.now()) {
        end(s, 'Window expired while the runner was unavailable.')
        continue
      }
    }
    if (!s) continue
    const prior = JSON.stringify(s)
    await advance(state, source, plan, s)
    if (prior !== JSON.stringify(s)) changed = true
  }
  return changed
}
