import { discoveryInputs, localQuery, selectedRepos } from './links.ts'
import { localPins } from './multi.ts'
import {
  repoNames,
  noBuildReason,
  busy,
  awaitingReview,
  type Project,
  type Run,
} from '../src/model.ts'
import { dismissGroup } from './backlog.ts'
import { measured } from './meter.ts'
import type { Checkout } from './native.ts'
import { askDiscovery, codex, subscriptionBuilder, type Builder } from './builder.ts'
import { rotateSources } from './source-scope.ts'
import { projectContext } from './project-map.ts'
import { checkSnapshotCapacity, clean, guidance, validateProject } from './git.ts'
import {
  access,
  type Settings,
  type Plan,
  type Session,
  type Finding,
  type Idea,
  planCommand,
  reviewBudgetUsed,
  discovery,
  discoveryRequirements,
  firstDue,
  newSession,
  scopeProject,
  reserveCall,
  selectionReason,
} from './standing.ts'
export {
  nextDaily,
  type AutonomyState,
  type Settings,
  type Plan,
  type Session,
} from './standing.ts'
import type { Store } from './store.ts'

export type Dispatch = {
  project: Project
  builder: Builder
  signal: AbortSignal
  check: () => void
}
async function discover(
  store: Store,
  plan: Plan,
  p: Project,
  base: string,
  session: string,
  agent: Builder,
  signal: AbortSignal,
) {
  const scope =
    plan.mode === 'wildcard' ? { ...p, editable: rotateSources(p.editable, session) } : p
  if (p.linked?.length) {
    const checkouts: Checkout[] = []
    const inputs = discoveryInputs(
      repoNames(p).map((repo) => {
        const { base } = clean(repo.path)
        checkSnapshotCapacity(validateProject(repo, base))
        checkouts.push({ path: repo.path, start: base, key: repo.key })
        const project =
          plan.mode === 'wildcard'
            ? { ...repo, editable: rotateSources(repo.editable, session) }
            : repo
        return {
          repo,
          ...projectContext(project, base, localQuery(repo.key, plan.goal)),
          guidance: guidance(repo, base),
        }
      }),
      plan.goal,
    )
    const request = discovery(store.state, plan, p, inputs.files, inputs.guides, inputs.references)
    const raw = await askDiscovery(agent, request.prompt, signal, checkouts)
    signal.throwIfAborted()
    return request.parse(raw)
  }
  const { editable: files, readOnly } = projectContext(scope, base, plan.goal)
  const request = discovery(
    store.state,
    plan,
    p,
    files,
    guidance(p, base),
    p.contextFiles?.length ? readOnly : undefined,
  )
  const raw = await askDiscovery(agent, request.prompt, signal, [{ path: p.path, start: base }])
  signal.throwIfAborted()
  return request.parse(raw)
}

export class Autonomy {
  private running?: { session: Session; controller: AbortController }
  constructor(
    private store: Store,
    private now = () => Date.now(),
  ) {
    const state = store.state.autonomy
    if (!state) return
    for (const s of state.sessions)
      if (!s.ended) {
        s.ended = now()
        s.reason = 'Interrupted by runner restart. This session will not repeat.'
      }
    // A replacement local executable cannot inherit a previous adapter's opt-in.
    for (const plan of state.plans) if (plan.connection === 'External agent') plan.enabled = false
  }
  get connection(): Settings['connection'] | undefined {
    const { builder, state } = this.store
    if (builder === codex) return state.localAgent
    return builder.ask ? 'External agent' : undefined
  }
  get data() {
    return (this.store.state.autonomy ??= { plans: [], sessions: [] })
  }
  reserved(id: string) {
    return this.store.active.has('autonomy/' + id)
  }
  private checkConnection(plan: Settings) {
    if (this.connection !== plan.connection)
      throw Error('The saved connection is unavailable. No fallback is allowed.')
  }
  control(body: unknown) {
    const cmd = planCommand(this.store.state, body)
    if (cmd.action === 'create') {
      const input = cmd.settings
      if (this.data.plans.some((p) => p.id === input.id)) return
      this.checkConnection(input)
      const branches: Record<string, string> = {}
      for (const scope of input.projects) {
        const p = this.store.project(scope.id)
        access(p, scope, input)
        if (Object.hasOwn(branches, p.id)) throw Error('Select each project once.')
        const pins = localPins(p, input.repositories)
        branches[p.id] = pins?.[0].branch ?? clean(p.path).branch
        for (const pin of pins ?? []) branches[p.id + '/' + pin.id] = pin.branch
      }
      const next = firstDue(input, this.now())
      this.data.plans.unshift({
        ...input,
        branches,
        next,
        enabled: true,
      })
    } else if (cmd.action === 'dismiss') {
      dismissGroup(this.store.state, cmd.id)
    } else {
      const plan = this.data.plans.find((p) => p.id === cmd.id)
      if (!plan || plan.stopped) throw Error('This plan is no longer available.')
      if (cmd.action === 'resume') {
        this.checkConnection(plan)
        if (plan.next === undefined) throw Error('This session has ended.')
        plan.enabled = true
        delete plan.pauseReason
      } else {
        plan.enabled = false
        if (cmd.action === 'stop') {
          plan.stopped = true
          delete plan.next
          if (this.running?.session.plan === plan.id)
            this.running.controller.abort('Stopped by you.')
        }
      }
    }
    this.store.save()
  }
  stopRun(run: Run) {
    if (this.running && this.running.session.id === run.autonomy)
      this.control({ action: 'stop', id: this.running.session.plan })
  }
  async tick() {
    if (this.running || !this.store.state.autonomy) return
    const now = this.now()
    for (const plan of [...this.data.plans].reverse()) {
      if (!plan.enabled || plan.next === undefined || plan.next > now) continue
      if (
        plan.when !== 'now' &&
        this.store.occupiedSlots >= (this.store.state.parallel ?? 1) &&
        plan.next + plan.minutes * 60000 > now
      )
        continue
      const session = newSession(plan, now)
      const deadline = session.deadline
      this.data.sessions.unshift(session)
      this.store.save()
      const controller = new AbortController()
      this.running = { session, controller }
      const timer = setTimeout(
        () => controller.abort('Time budget reached.'),
        Math.max(1, deadline - now),
      )
      try {
        if (deadline <= now) session.reason = 'Window expired while the runner was unavailable.'
        else session.reason = await this.work(plan, session, controller.signal)
      } catch (error) {
        session.reason = controller.signal.aborted
          ? String(controller.signal.reason)
          : message(error)
      } finally {
        clearTimeout(timer)
        session.ended = this.now()
        this.running = undefined
        this.store.save()
      }
      return
    }
  }
  private async work(plan: Plan, session: Session, signal: AbortSignal) {
    const store = this.store
    const canStart = () => {
      signal.throwIfAborted()
      if (this.now() >= session.deadline) throw Error('Time budget reached.')
      this.checkConnection(plan)
    }
    const limitReached = () => reviewBudgetUsed(store.state, plan)
    for (const scope of plan.projects) {
      canStart()
      if (session.objectives >= plan.objectives) return 'Objective limit reached.'
      if (session.calls >= plan.calls) return 'Provider call limit reached.'
      if (limitReached()) return 'Pending review limit reached.'
      if (store.occupiedSlots >= (store.state.parallel ?? 1)) return 'No available runner slot.'
      const finding: Finding = { project: scope.id, ideas: [], note: 'Looking for ideas' }
      session.findings.push(finding)
      const key = 'autonomy/' + scope.id
      if (
        awaitingReview(store.state, scope.id) ||
        store.state.runs.some((r) => r.project === scope.id && busy(r))
      ) {
        finding.note = 'Project busy or awaiting review.'
        continue
      }
      const slot = new AbortController()
      store.active.set(key, slot)
      const release = () => {
        if (store.active.get(key) === slot) store.active.delete(key)
      }
      try {
        const p = store.project(scope.id)
        access(p, scope, plan)
        const pins = localPins(p, plan.repositories)
        const { branch, base } = pins?.[0] ?? clean(p.path)
        if (branch !== plan.branches[p.id])
          throw Error('Project branch changed. Create a new plan.')
        if (pins?.some((r) => r.branch !== plan.branches[p.id + '/' + r.id]))
          throw Error('Repository branch changed. Create a new plan.')
        finding.base = base
        if (!pins) checkSnapshotCapacity(validateProject(p, base))
        const book = store.state.preferences?.[p.id]
        const project = scopeProject(p, plan, scope)
        const memory = store.state.memory?.[p.id]?.version
        const check = () => {
          canStart()
          if (reviewBudgetUsed(store.state, plan, { session: session.id, project: p.id }))
            throw Error('Pending review limit reached.')
          const head = pins?.[0] ?? clean(p.path)
          if (
            store.project(p.id) !== p ||
            (pins &&
              selectedRepos(p, plan.repositories).some((repo, i) => {
                const head = clean(repo.path)
                return head.base !== pins[i].base || head.branch !== pins[i].branch
              })) ||
            branch !== head.branch ||
            base !== head.base ||
            (plan.inputs.includes('preferences') &&
              (book !== store.state.preferences?.[p.id] ||
                memory !== store.state.memory?.[p.id]?.version))
          )
            throw Error('Project or preferences changed during the session.')
        }
        const upstream =
          store.builder === codex ? subscriptionBuilder(store.state.localAgent!) : store.builder
        const reserve = (retry: boolean) => {
          check()
          reserveCall(plan, session, retry)
          store.save()
        }
        let selected: Idea | undefined
        if (plan.mode !== 'objective') {
          session.reason = 'Inspecting ' + p.name
          reserve(false)
          const usage = (finding.discoveryUsage = { calls: 0 })
          Object.assign(
            finding,
            await discover(
              store,
              plan,
              project,
              base,
              session.id,
              measured(upstream, { usage }),
              AbortSignal.any([signal, slot.signal]),
            ),
          )
          check()
          selected = finding.ideas.find((i) => !i.reason)
          for (const i of finding.ideas) if (!i.reason) i.reason = 'Deferred for another session.'
          if (!selected) continue
          if (plan.calls - session.calls < 2) {
            finding.note = 'Too few calls left to build and verify.'
            return finding.note
          }
          selected.reason = selectionReason(plan)
        }
        if (limitReached()) return (finding.note = 'Pending review limit reached.')
        if (store.occupiedSlots > (store.state.parallel ?? 1))
          return (finding.note = 'Runner capacity reduced.')
        session.reason = 'Building in ' + p.name
        session.objectives++
        release()
        const run = store.start(
          p.id,
          selected?.goal ?? plan.goal,
          '',
          undefined,
          undefined,
          selected
            ? {
                defect: plan.mode === 'wildcard' && selected.kind === 'fix' ? true : undefined,
                autonomous: {
                  session: session.id,
                  requirements: discoveryRequirements(selected),
                  preferences: plan.inputs.includes('preferences'),
                },
              }
            : {
                scheduledSession: session.id,
                effort: 'auto',
                version: scope.version,
                repositories: plan.repositories,
                evidence: plan.evidence,
              },
        )
        if (selected) {
          run.discoveryFile = selected.file
          selected.run = run.id
        }
        // Reserve before counting a call. A blocked request never reached
        // the adapter and must not show up as measured provider usage.
        const counted = measured(upstream, run)
        const agent: Builder = async (...args) => {
          reserve(!!args[1].repairReason)
          const edits = await counted(...args)
          check()
          return edits
        }
        agent.native = counted.native
        agent.ask = async (...args) => {
          reserve(!!args[5])
          const raw = await counted.ask!(...args)
          check()
          return raw
        }
        finding.note = 'Building and verifying'
        store.save()
        await store.execute(run, undefined, { builder: agent, signal, project, check })
        finding.note =
          run.status !== 'review'
            ? (run.error ?? 'Stopped.')
            : run.verification?.manual
              ? 'Project checks passed. Review the visual result manually.'
              : 'Verified and ready for review.'
        canStart()
      } catch (error) {
        finding.note = message(error)
        canStart()
      } finally {
        release()
        store.drain()
        store.save()
      }
    }
    const outcomes = store.state.runs.filter((r) => r.autonomy === session.id)
    if (outcomes.some((r) => r.status === 'failed')) return 'Finished with failed checks or builds.'
    if (outcomes.length) return 'Finished selected projects.'
    return noBuildReason(session.findings)
  }
}
function message(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 400) : 'Interrupted.'
}
