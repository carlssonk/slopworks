import { publishCapture } from './captures.ts'
import { captureAgentScene } from './agent-scene.ts'
import { hasMedia, hasVideo } from '../src/verification.ts'
import { branchStatus, retainLinks, pendingPublication } from './links.ts'
import { localPins, approveAll, produceLinked, preflight } from './multi.ts'
import { repoNames, atReviewLimit, canSubmit, projectFull, blocksDecision } from '../src/model.ts'
import { restoreHistory } from './history.ts'
import { sources, validateChanges } from './git.ts'
import {
  afterApproval,
  checkDependency,
  resolveDependencies,
  dependencies,
  refreshFailure,
} from './review-queue.ts'
import { effortRisk, needsChallenge, type EffortMode } from '../src/effort.ts'
import { visualSheet } from './providers/visual.ts'
import { Screenshots } from './screenshots.ts'
import { availableParallelism, tmpdir } from 'node:os'
import { challenge, refine, refineRequest } from './objective.ts'
import { rehearseProject, observedProject } from './verify.ts'
import { secondReviewer, type SecondOpinion } from '../src/model.ts'
import { Autonomy, type Dispatch } from './autonomy.ts'
import { promotion as promote, recheckIdea, linkIdea, type Promotion } from './backlog.ts'
import { pinPreferences } from './preferences.ts'
import { pinMemory } from './memory.ts'
import { confirmed } from '../src/memory.ts'
import { measured } from './meter.ts'
import { keepRegressions, pinProof, regression, rememberCheck, type OwnerProof } from './proof.ts'
import type { DemoTimings } from './verify.ts'
import { localVisual } from './local-visual.ts'
import { pinVisualRepair, repairDefect } from './visual.ts'
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  renameSync,
  cpSync,
  copyFileSync,
  constants,
  existsSync,
  realpathSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import {
  type Run,
  type Project,
  type State,
  type Region,
  type Moment,
  viewsFor,
  busy,
} from '../src/model.ts'
import { approve, reviewHead, clean, connect, validateProject, git } from './git.ts'
import { codex, subscriptionBuilder, type Builder } from './builder.ts'
import { extractMoment } from './providers/moment.ts'
import { attach, connected, preserveBuildProfiles } from './projects.ts'
import { retryContext, dismiss } from './retry.ts'
import type { RetryEdit } from './decision.ts'
import { produce } from './pipeline.ts'

export function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).slice(0, 600)
}

// A runtime preview is optional context. A broken baseline can still be
// described or fixed from source. Verification remains mandatory for review.
async function optionalObservation(project: Project, base: string, signal: AbortSignal) {
  try {
    return await observedProject(project, base, signal)
  } catch {
    signal.throwIfAborted()
    return project
  }
}

export class Store {
  autonomy: Autonomy
  state: State
  file: string
  dir: string
  builder: Builder
  screenshots = new Screenshots()
  active = new Map<string, AbortController>()
  private waiting = new Map<string, () => void>()
  get occupiedSlots() {
    return this.active.size
  }
  drain() {
    resolveDependencies(this.state)
    for (const [id, admit] of this.waiting) {
      const run = this.run(id)
      if (
        run.status === 'queued' &&
        (run.waitFor ||
          this.occupiedSlots >= (this.state.parallel ?? 1) ||
          projectFull(this.state, this.project(run.project)))
      )
        continue
      this.waiting.delete(id)
      admit()
    }
  }

  constructor(dir: string, builder: Builder = codex, now = () => Date.now()) {
    this.dir = dir
    this.builder = builder
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = join(dir, 'state.json')
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { runs: [], projects: [], timeout: 5 }
    const { changed } = restoreHistory(this.state)
    if (changed) {
      const backup = join(dir, 'history-before-upgrade.json')
      if (!existsSync(backup)) copyFileSync(this.file, backup, constants.COPYFILE_EXCL)
    }
    // External adapters may be single-instance. Built-in runners isolate their work.
    this.state.parallel = builder === codex ? Math.min(2, availableParallelism()) : 1
    for (const run of this.state.runs)
      if (run.visual?.status === 'pending')
        run.visual = { status: 'unavailable', reason: 'provider' }
    for (const run of this.state.runs.filter(busy)) {
      run.status = 'failed'
      delete run.phase
      delete run.repairReason
      run.error = 'Slopworks stopped before verification completed.'
      if (run.status === 'failed') refreshFailure(this.state, run)
    }
    this.autonomy = new Autonomy(this, now)
    this.save()
    for (const id of new Set(this.state.runs.filter((r) => r.refreshPending).map((r) => r.project)))
      this.advanceReviews(id)
  }
  private advanceReviews(project: string) {
    if (this.state.runs.some((r) => r.project === project && busy(r) && !r.waitFor)) return
    for (const prior of this.state.runs.slice().reverse()) {
      if (prior.project !== project || prior.status !== 'review' || !prior.refreshPending) continue
      const { approval, head, version } = prior.refreshPending
      delete prior.refreshPending
      try {
        const p = this.project(project)
        const branch = clean(p.path)
        if (
          branch.branch !== prior.branch ||
          branch.base !== head ||
          (version ?? prior.profileVersion) !== (p.version ?? p.id)
        )
          throw Error('The branch or project settings changed again. Update this review manually.')
        const next = this.start(project, prior.goal, prior.criteria, prior.id, undefined, {
          refresh: true,
          after: approval,
        })
        void this.execute(next)
        return
      } catch (error) {
        prior.refreshIssue = errorText(error)
        this.save()
      }
    }
  }
  async prepare<T>(key: string, client: AbortSignal, work: (signal: AbortSignal) => Promise<T>) {
    if (this.active.has(key) || this.occupiedSlots >= (this.state.parallel ?? 1))
      throw Error('No slot available. Try again when a slot opens.')
    const controller = new AbortController()
    const signal = AbortSignal.any([
      client,
      controller.signal,
      AbortSignal.timeout(Math.min(this.state.timeout * 60000, 120000)),
    ])
    this.active.set(key, controller)
    try {
      signal.throwIfAborted()
      const result = await work(signal)
      signal.throwIfAborted()
      return result
    } finally {
      this.active.delete(key)
      this.drain()
    }
  }
  async secondOpinion(
    id: string,
    input: Pick<SecondOpinion, 'candidate' | 'agent' | 'screenshots'>,
    client: AbortSignal,
  ) {
    const run = this.run(id)
    const p = this.project(run.project)
    const { agent, candidate, screenshots } = input
    if (
      this.builder !== codex ||
      secondReviewer(run) !== agent ||
      !run.diff ||
      (screenshots && (!hasMedia(run) || (run.recording && run.recording.kind !== 'browser')))
    )
      throw Error('Choose a different local reviewer for a verified change.')
    const check = () => {
      if (
        run.secondOpinion ||
        run.candidate !== candidate ||
        this.project(run.project) !== p ||
        this.state.runs.some((r) => r.parent === id && busy(r)) ||
        (run.repositories ? preflight(p, run).applied > 0 : reviewHead(p, run).base !== run.base)
      )
        throw Error('This review has changed. Reopen Checks.')
    }
    check()
    return this.prepare('opinion/' + id, client, async (signal) => {
      // No builder conversation, prior verdict or attached crash report crosses
      // providers. The reviewer gets only the evidence enumerated in challenge().
      const ask = measured(subscriptionBuilder(agent), run).ask!
      const result = await challenge(
        { ...run, evidence: undefined, screenshots },
        ask,
        signal,
        async () => {
          const sheet = await visualSheet(
            join(this.dir, id),
            run,
            AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            undefined,
            true,
          )
          signal.throwIfAborted()
          check()
          return sheet
        },
      )
      signal.throwIfAborted()
      check()
      if (!result || result.verdict === 'unavailable')
        throw Error(
          'No verified response from ' +
            agent +
            '. Check your local subscription login and usage limits, then try again.',
        )
      run.secondOpinion = {
        agent,
        candidate,
        screenshots,
        verdict: result.verdict,
        finding: result.finding,
        check: result.check,
      }
      this.save()
      return run.secondOpinion
    })
  }
  async rehearse(
    path: string,
    profile: unknown,
    base: string,
    client: AbortSignal,
    keep?: string[],
  ) {
    const project = connect(path, profile, base)
    keepRegressions(
      project,
      this.state.projects.find((p) => p.path === project.path && !p.disconnected),
      keep,
    )
    return this.prepare('test/' + project.path, client, async (signal) => {
      const { checks } = await rehearseProject(project, base, signal)
      if (clean(project.path).base !== base) throw Error('Project changed. Inspect it again.')
      return { base, checks }
    })
  }
  async previewApp(project: string, version: string, agent: string, client: AbortSignal) {
    const p = this.project(project)
    if (p.repository || (p.runner && (p.runner.kind !== 'browser' || p.runner.web)))
      throw Error('Preview needs a local browser project or static site.')
    const unavailable = () =>
      this.project(project) !== p ||
      version !== (p.version ?? p.id) ||
      agent !== this.agent ||
      this.autonomy.reserved(project) ||
      atReviewLimit(this.state, project) ||
      !canSubmit(this.state, p)
    if (unavailable()) throw Error('Project or agent unavailable. Reopen the task.')
    const { base } = clean(p.path)
    validateProject(p, base)
    return this.prepare('preview/' + project, client, async (signal) => {
      const { image } = await rehearseProject(p, base, signal, 'preview')
      if (!image || unavailable() || clean(p.path).base !== base)
        throw Error('Project changed. Preview the app again.')
      return this.screenshots.keep({ project: p, base, agent, image })
    })
  }
  async refine(project: string, body: unknown, client: AbortSignal) {
    const input = refineRequest.parse(body)
    const p = this.project(project)
    const planner =
      this.builder === codex && this.state.localAgent
        ? subscriptionBuilder(this.state.localAgent)
        : this.builder
    const ask = planner.ask
    const blocked = () =>
      this.autonomy.reserved(project) ||
      atReviewLimit(this.state, project) ||
      !canSubmit(this.state, p)
    if (!ask || input.agent !== this.agent || input.version !== (p.version ?? p.id) || blocked())
      throw Error('Project or agent unavailable. Reopen the task.')
    const { base, branch } = clean(p.path)
    if (input.contextBase && input.contextBase !== base)
      throw Error('Project changed. Refresh the project context.')
    validateProject(p, base)
    const book = this.state.preferences?.[project]
    const memory = this.state.memory?.[project]
    return this.prepare('refine/' + project, client, async (signal) => {
      // Rehearsal assumes a successful launch. An owner may be asking for a
      // draft precisely because the configured program cannot start.
      const observed =
        input.proof && input.proof.kind !== 'browser'
          ? p
          : await optionalObservation(p, base, signal)
      if (
        this.project(project) !== p ||
        blocked() ||
        this.state.memory?.[project] !== memory ||
        this.state.preferences?.[project] !== book ||
        (input.screenshot && clean(p.path).base !== base)
      )
        throw Error('Project changed. Request a fresh draft.')
      const image = input.screenshot
        ? this.screenshots.get(input.screenshot, p, this.agent, base)
        : undefined
      const result = await refine(
        observed,
        base,
        input,
        [...(book?.rules.map((r) => r.text) ?? []), ...confirmed(this.state, project)],
        ask,
        signal,
        image,
        planner.native,
      )
      const now = clean(p.path)
      if (
        this.project(project) !== p ||
        now.base !== base ||
        now.branch !== branch ||
        blocked() ||
        this.state.memory?.[project] !== memory ||
        this.state.preferences?.[project] !== book
      )
        throw Error('Project changed. Request a fresh draft.')
      return { ...result, base }
    })
  }
  get agent() {
    return this.builder === codex ? (this.state.localAgent ?? 'Codex') : 'External agent'
  }
  save() {
    for (const r of this.state.runs) if (!busy(r)) delete r.buildProfile
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
  configure(id: string, profile: unknown, base: string, keep?: string[], taskLimit?: number) {
    const current = this.project(id)
    if (
      this.autonomy.reserved(id) ||
      this.state.runs.some((r) => r.project === id && busy(r) && r.autonomy)
    )
      throw new Error('Finish this project’s automated session before editing its settings.')
    const project = retainLinks(current, { ...connect(current.path, profile, base), id })
    keepRegressions(project, current, keep)
    project.taskLimit = taskLimit ?? current.taskLimit
    preserveBuildProfiles(this.state, current)
    this.state.projects[this.state.projects.indexOf(current)] = project
    this.drain()
    this.save()
    return project
  }
  add(path: string, profile?: unknown, base?: string) {
    const project = attach(this.state, connect(path, profile, base))
    this.save()
    return project
  }
  async sample() {
    const path = join(this.dir, 'fjord')
    if (!this.state.projects.length) {
      if (!existsSync(path)) {
        mkdirSync(path)
        cpSync(resolve('sample/site'), join(path, 'site'), { recursive: true })
        git(path, 'init', '-b', 'main')
        git(path, 'add', '.')
        git(
          path,
          '-c',
          'user.name=Slopworks',
          '-c',
          'user.email=local@slopworks.invalid',
          'commit',
          '-m',
          'Initial sample site',
        )
      }
      const p = this.add(realpathSync(path))
      const run = this.start(
        p.id,
        'Redesign the Lofoten landing page',
        'Lofoten Islands',
        undefined,
        undefined,
        { sample: true },
      )
      await this.execute(run)
    }
  }
  run(id: string) {
    const run = this.state.runs.find((r) => r.id === id)
    if (!run) throw new Error('Unknown run.')
    return run
  }
  evidence(id: string) {
    return this.run(id)
  }
  project(id: string) {
    return connected(this.state, id)
  }
  start(
    project: string,
    goal: string,
    criteria: string,
    parent?: string,
    feedback?: string,
    {
      repositories: scope,
      waitFor,
      version,
      promotion,
      after,
      proof,
      defect,
      screenshot,
      evidence,
      effort,
      recommendedHigh,
      contextPin,
      autonomous,
      scheduledSession,
      sample,
      retry,
      region,
      moment,
      refresh,
      rerecord,
      visualRepair,
    }: {
      proof?: OwnerProof
      waitFor?: string
      repositories?: string[]
      version?: string
      promotion?: Promotion
      after?: string
      defect?: boolean
      screenshot?: string
      evidence?: string
      effort?: EffortMode
      recommendedHigh?: boolean
      contextPin?: { version: string; base: string }
      scheduledSession?: string
      autonomous?: {
        session: string
        requirements: NonNullable<Run['requirements']>
        preferences: boolean
      }
      visualRepair?: Run['visualRepair']
      rerecord?: boolean
      refresh?: boolean
      sample?: boolean
      retry?: { run: Run; edit?: RetryEdit }
      region?: Region
      moment?: Moment
    } = {},
  ) {
    if (
      this.autonomy.reserved(project) ||
      !canSubmit(this.state, this.project(project)) ||
      ((parent || retry || autonomous || scheduledSession) &&
        this.state.runs.some((r) => r.project === project && busy(r) && !r.waitFor))
    )
      throw new Error('This project is busy.')
    const p = this.project(project)
    if (version && version !== (p.version ?? p.id))
      throw Error('Project settings changed. Reopen this task.')
    const parentRun = parent ? this.run(parent) : undefined
    const previous = retry?.run ?? parentRun
    if (
      previous &&
      (p.linked?.length || previous.repositories) &&
      previous.profileVersion !== (p.version ?? p.id)
    )
      throw Error('Repository permissions have changed. Start a new task.')
    const pins = localPins(p, scope ?? previous?.repositories?.map((r) => r.id))
    if (pins && (rerecord || visualRepair || screenshot || proof))
      throw Error('This action requires a single repository.')
    const { base, branch } = pins?.[0] ?? clean(p.path)
    if (contextPin && (base !== contextPin.base || (p.version ?? p.id) !== contextPin.version))
      throw Error('Project changed. Refresh the project context.')
    const context = retry
      ? retryContext(this.state.runs, retry.run, p, base, branch, retry.edit)
      : undefined
    if (
      retry &&
      !retry.edit &&
      !refresh &&
      !rerecord &&
      retry.run.provider !== 'Sample' &&
      retry.run.provider !== this.agent
    )
      throw new Error('Builder changed. Use Edit & retry with the current builder.')
    const old = parentRun
    const status = old && pins ? branchStatus(old, pins) : undefined
    if (status?.applied) throw Error('Finish publication before changing this review.')
    if (
      refresh &&
      (!old?.checks?.length ||
        !old.candidate ||
        (status ? !status.changed.length : old.base === base || base === old.candidate) ||
        region ||
        moment)
    )
      throw new Error('No branch update is available for this review.')
    if (
      rerecord &&
      (!old?.checks?.length ||
        !old.candidate ||
        p.runner?.kind !== 'browser' ||
        refresh ||
        region ||
        moment ||
        git(p.path, 'rev-parse', (old.refNamespace ?? 'refs/frame/') + old.id) !== old.candidate ||
        git(p.path, 'rev-parse', old.candidate + '^') !== base)
    )
      throw new Error('Cannot record this revision.')
    const mark = region ?? moment
    if (
      mark &&
      (!old?.checks?.length ||
        !old.candidate ||
        !feedback ||
        !hasMedia(old) ||
        !viewsFor(old.recording?.kind).includes(mark.device) ||
        (moment && (!hasVideo(old) || region)))
    )
      throw new Error('Choose a single screenshot or recording on a verified revision.')
    if (
      old &&
      (old.project !== project ||
        old.status !== 'review' ||
        (!refresh && (status ? status.changed.length > 0 : old.base !== base)) ||
        old.branch !== branch)
    )
      throw new Error('Review no longer current. Start a fresh task.')
    if (atReviewLimit(this.state, project, old?.id))
      throw new Error('Finish an open review for this project first.')
    if (!pins) validateProject(p, base)
    const run: Run = {
      waitFor,
      repositories: pins,
      afterApproval: after,
      dependsOn: dependencies(this.state, project, branch, base),
      project,
      id: crypto.randomUUID(),
      base,
      branch,
      goal,
      criteria,
      feedback,
      region,
      moment,
      recording: p.runner
        ? { kind: p.runner.kind, seed: p.runner.kind === 'game' ? p.runner.seed : undefined }
        : undefined,
      parent,
      revision: old ? old.revision + 1 : 1,
      refresh,
      rerecord,
      visualRepair,
      requirements: visualRepair ? old?.feature?.requirements : undefined,
      provider: refresh || rerecord ? old!.provider : sample ? 'Sample' : this.agent,
      time: Date.now(),
      localReviewer:
        !sample && !refresh && p.runner?.kind !== 'cli' ? this.state.localReviewer : undefined,
      profileVersion: p.version ?? p.id,
      ...context,
      timeout: this.state.timeout,
      status:
        !waitFor && !projectFull(this.state, p) && this.occupiedSlots < (this.state.parallel ?? 1)
          ? 'building'
          : 'queued',
    }
    if (waitFor && (screenshot || contextPin))
      throw Error('Screenshots and version-specific context require an independent task.')
    checkDependency(this.state, run)
    if (promotion) {
      if (!this.builder.ask || parent || retry || autonomous || sample)
        throw Error('Choose a connection with a browser planner.')
      const proposed = promote(promotion, p, this.agent, branch)
      if (pins) {
        const src = proposed.idea.file
        const rev = pins.find((r) => src.startsWith(r.key + '/') && !r.readOnly)
        const repo = repoNames(p).find((r) => r.id === rev?.id)
        if (!rev || !repo) throw Error('Idea source changed.')
        const file = src.slice(rev.key.length + 1)
        recheckIdea(proposed.idea, {
          [src]: sources({ ...repo, editable: [file] }, rev.base)[file],
        })
      } else recheckIdea(proposed.idea, sources({ ...p, editable: [proposed.idea.file] }, base))
      Object.assign(run, proposed)
    }
    if (!autonomous || autonomous.preferences)
      pinMemory(
        this.state,
        run,
        retry && !retry.edit ? retry.run : refresh || rerecord || visualRepair ? old : undefined,
      )
    if (autonomous) {
      run.autonomy = autonomous.session
      run.requirements = autonomous.requirements
      if (run.requirements.some((r) => r.interactive)) run.defect = defect
      if (autonomous.preferences) pinPreferences(this.state, run)
      delete run.localReviewer
    } else {
      pinPreferences(this.state, run)
      if (scheduledSession) {
        run.autonomy = scheduledSession
        delete run.localReviewer
      } else pinVisualRepair(this.state, run)
    }
    if (!autonomous && !sample) {
      const prior = retry?.edit ? undefined : (retry?.run ?? old)
      run.evidence = evidence || (prior?.provider === run.provider ? prior?.evidence : undefined)
      const previous = retry?.run ?? old
      const policy = effort ?? (previous?.autoEffort ? 'auto' : prior?.effort)
      if (policy === 'auto' && !run.refresh && !run.rerecord) {
        const recommended = recommendedHigh ?? prior?.autoEffort?.recommended
        const risk = effortRisk([run.goal, run.criteria, run.feedback].join('\n'), recommended)
        run.autoEffort = { risk, recommended }
        run.effort = risk || run.repaired ? 'high' : 'standard'
      } else if (policy !== 'auto') run.effort = policy
      if (
        p.runner?.kind === 'browser' &&
        (this.builder.ask || proof?.kind === 'browser' || prior?.proof?.kind === 'browser')
      )
        run.defect = defect ?? prior?.defect
      else if (defect) throw Error('Reproduction needs a browser project and a planner.')
      if ((run.autoEffort || run.effort === 'high') && !this.builder.ask)
        throw Error('Independent review needs a planning connection.')
    }
    pinProof(p, run, proof ?? (retry?.edit ? undefined : (retry?.run.proof ?? old?.proof)))
    if (pins) delete run.autoVisualRepair
    if (screenshot) {
      if (autonomous || sample || parent || retry || !this.builder.ask)
        throw Error('Screenshots require a new Direct task.')
      this.screenshots.stage(screenshot, run, p)
    }
    if (run.status === 'building') this.active.set(run.id, new AbortController())
    if (promotion) linkIdea(promotion.group, run.id)
    this.state.runs.unshift(run)
    this.save()
    return run
  }
  private async reviewVisuals(run: Run, dir: string, timings: DemoTimings) {
    const reviewer = run.localReviewer!
    const agent = this.state.localAgent
    const signal = AbortSignal.timeout(180000)
    const adapter = reviewer === 'adapter' ? this.builder : subscriptionBuilder(reviewer)
    run.visual = await localVisual(run, dir, timings, measured(adapter, run), signal)
    const defect = repairDefect(this.state, run)
    if (defect) {
      if (agent !== this.state.localAgent || run.provider !== this.agent)
        run.visualRepairSkipped = 'Visual repair skipped because the builder changed.'
      else {
        try {
          const next = this.start(run.project, run.goal, run.criteria, run.id, run.feedback, {
            visualRepair: defect,
          })
          void this.execute(next)
          return
        } catch {
          run.visualRepairSkipped = 'Visual repair skipped. Check the branch and working tree.'
        }
      }
    }
    this.save()
  }
  async execute(run: Run, exampleEdits?: Record<string, string>, dispatch?: Dispatch) {
    if (!!run.autonomy !== !!dispatch) throw Error('Missing autonomy reservation.')
    if (run.startedAt || this.waiting.has(run.id)) throw Error('Run already dispatched.')
    const screenshot = this.screenshots.take(run)
    const waited = run.status === 'queued'
    if (waited) {
      await new Promise<void>((resume) => {
        this.waiting.set(run.id, () => {
          if (run.status === 'queued') {
            this.active.set(run.id, new AbortController())
            run.status = 'building'
          }
          resume()
        })
        this.drain()
      })
      if (run.status === 'cancelled' || run.status === 'review') return
    }
    const controller = this.active.get(run.id)
    if (!controller) throw new Error('Run not scheduled.')
    run.startedAt ??= Date.now()
    let p = dispatch?.project ?? run.buildProfile ?? structuredClone(this.project(run.project))
    const signal = dispatch
      ? AbortSignal.any([controller.signal, dispatch.signal])
      : controller.signal
    const budget = (run.timeout ?? this.state.timeout) * 60000
    const deadline = Date.now() + budget
    const timer = setTimeout(() => controller.abort('Time limit reached.'), budget)
    let previewDir: string | undefined
    try {
      signal.throwIfAborted()
      if (waited && !run.repositories) {
        const { base, branch } = clean(p.path)
        if (base !== run.base || branch !== run.branch)
          throw new Error('The project branch changed while queued. Start again.')
        validateProject(p, base)
      }
      const parent = run.parent ? this.run(run.parent) : undefined
      const dir = join(this.dir, run.id)
      let image: string | undefined
      if (run.screenshots) {
        if (
          !screenshot ||
          run.provider !== this.agent ||
          (p.version ?? p.id) !== run.profileVersion
        )
          throw Error('Project or agent changed. Preview the app again.')
        previewDir = mkdtempSync(join(tmpdir(), 'slopworks-preview-'))
        image = join(previewDir, 'original.png')
        writeFileSync(image, Buffer.from(screenshot, 'base64'), { mode: 0o600 })
      }
      if (parent && run.visualRepair && run.resume !== 'verification')
        image = resolve(this.dir, parent.id, run.visualRepair.view + '-after.png')
      if (parent && run.region)
        image = resolve(this.dir, parent.id, run.region.device + '-after.png')
      if (parent && run.moment && run.resume !== 'verification') {
        mkdirSync(dir, { recursive: true })
        image = await extractMoment(
          resolve(this.dir, parent.id, run.moment.device + '-after.webm'),
          join(dir, 'feedback.png'),
          run.moment,
          signal,
        )
      }
      if (
        !dispatch &&
        parent &&
        !run.repositories &&
        !run.rerecord &&
        !run.refresh &&
        run.resume !== 'verification' &&
        run.provider !== 'Sample' &&
        (!run.proof || run.proof.kind === 'browser')
      )
        p = await optionalObservation(p, parent.candidate ?? run.base, signal)
      const localAgent = this.state.localAgent
      const rawBuilder: Builder =
        dispatch?.builder ??
        (run.provider === 'Sample' && !run.rerecord
          ? async () =>
              exampleEdits ?? {
                'site/style.css': readFileSync(resolve('sample/editorial.css'), 'utf8'),
              }
          : this.builder === codex && localAgent
            ? subscriptionBuilder(localAgent)
            : this.builder)
      const builder = dispatch || run.provider === 'Sample' ? rawBuilder : measured(rawBuilder, run)
      const timings = run.repositories
        ? await produceLinked(p, run, parent, dir, signal, builder, image, async (phase) => {
            if (phase === 'verifying') run.status = 'verifying'
            run.phase = phase === 'verifying' ? undefined : phase
            this.save()
          })
        : await produce(p, run, parent, dir, signal, builder, image, async (phase) => {
            if (phase === 'checkpoint') {
              run.saved = { source: run.id, sha: run.candidate! }
              this.save()
              return
            }
            if (phase === 'verifying') run.status = 'verifying'
            run.phase = phase === 'verifying' ? undefined : phase
            this.save()
          })
      signal.throwIfAborted()
      const capture = deadline - Date.now() > 20000 && (await publishCapture(run, dir, signal))
      if (!capture && run.sceneModule) {
        // Leave time for cleanup and any independent challenge. A supplemental
        // render shouldn't consume the remaining verification budget.
        const remaining = deadline - Date.now() - (needsChallenge(run) ? 30000 : 5000)
        if (remaining < 5000)
          run.checks?.push('Skipped the supplemental scene because the task time limit was near.')
        else await captureAgentScene(p, run, dir, signal, remaining)
      }
      signal.throwIfAborted()
      dispatch?.check()
      if (builder.ask && hasMedia(run) && needsChallenge(run)) {
        run.phase = 'challenge'
        this.save()
        run.challenge = await challenge(run, builder.ask, signal, () =>
          visualSheet(
            dir,
            run,
            AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            undefined,
            true,
          ),
        )
        signal.throwIfAborted()
      }
      run.delivered = Date.now()
      if (parent) parent.status = 'revised'
      run.status = 'review'
      if (hasMedia(run) && run.localReviewer) {
        run.visual = { status: 'pending' }
        void this.reviewVisuals(run, dir, timings).catch(() =>
          console.warn('Could not save visual review.'),
        )
      }
    } catch (e) {
      run.error = signal.aborted ? String(signal.reason) : errorText(e)
      const cancelled = signal.reason === 'Stopped by you.'
      run.status = 'failed'
      if (cancelled && run.status === 'failed') run.status = 'cancelled'
    } finally {
      if (previewDir) rmSync(previewDir, { force: true, recursive: true })
      delete run.phase
      if (run.status !== 'failed' && !run.requirements?.[0]?.manual) delete run.requirements
      delete run.repairReason
      run.endedAt = Date.now()
      if (run.status === 'review') run.delivered ??= run.endedAt
      clearTimeout(timer)
      this.active.delete(run.id)
      if (run.status === 'failed' || run.status === 'cancelled') refreshFailure(this.state, run)
      this.drain()
      this.save()
      this.advanceReviews(run.project)
    }
  }
  decide(
    id: string,
    action:
      'approve' | 'reject' | 'redirect' | 'cancel' | 'refresh' | 'rerecord' | 'retry' | 'dismiss',
    reason: string,
    region?: Region,
    moment?: Moment,
    edit?: RetryEdit,
    saveCheck?: boolean,
    reviewMs?: number,
  ) {
    if ((region || moment) && action !== 'redirect')
      throw new Error('Only redirects can include a selection.')
    const run = this.run(id)
    if (action === 'dismiss') {
      dismiss(run)
      this.save()
      return
    }
    if (action === 'retry') {
      if (run.autonomy) throw Error('Start a new session or create a Direct task.')
      const next = this.start(run.project, run.goal, run.criteria, run.parent, run.feedback, {
        refresh: run.refresh,
        rerecord: run.rerecord,
        region: run.region,
        moment: run.moment,
        sample: !edit && run.provider === 'Sample',
        retry: { run, edit },
      })
      void this.execute(next)
      return
    }
    if (action === 'cancel' && busy(run)) {
      if (run.autonomy) this.autonomy.stopRun(run)
      if (run.status === 'queued') {
        run.status = 'cancelled'
        this.waiting.get(id)?.()
        this.waiting.delete(id)
        this.drain()
        refreshFailure(this.state, run)
        this.save()
        this.advanceReviews(run.project)
      } else this.active.get(id)?.abort('Stopped by you.')
      return
    }
    if (
      run.status !== 'review' ||
      this.autonomy.reserved(run.project) ||
      this.state.runs.some((r) => r.project === run.project && blocksDecision(r, action))
    )
      throw new Error('This review is not available.')
    const selected = run
    if (pendingPublication(run) && action !== 'approve')
      throw Error('Finish publishing this partially applied change first.')
    if (action === 'approve') {
      const target = this.project(run.project)
      const saved = saveCheck ? regression(target, selected) : undefined
      if (run.repositories) {
        if (saveCheck) throw Error('Save a regression on a single repository.')
        approveAll(target, run, () => this.save())
      } else {
        if (
          selected.profileVersion &&
          selected.profileVersion !== (target.version ?? target.id) &&
          selected.candidate
        )
          validateChanges(target, selected, selected.candidate)
        approve(target, selected)
      }
      if (saved) rememberCheck(this.state, target, saved)
      run.decided = Date.now()
      run.status = 'approved'
      afterApproval(this.state, run)
    } else if (action === 'reject' && reason) {
      run.reason = reason
      run.status = 'rejected'
      run.decided = Date.now()
    } else if (action === 'rerecord') {
      const next = this.start(run.project, run.goal, run.criteria, id, run.feedback, {
        rerecord: true,
      })
      void this.execute(next)
    } else if (action === 'refresh') {
      const next = this.start(run.project, run.goal, run.criteria, id, undefined, {
        refresh: true,
      })
      void this.execute(next)
    } else if (action === 'redirect' && reason) {
      const next = this.start(run.project, run.goal, run.criteria, id, reason, {
        region,
        moment,
      })
      void this.execute(next)
    } else throw new Error('A reason is required.')
    // A decision supersedes any advisory request, including in another tab.
    this.active.get('opinion/' + id)?.abort()
    if (reviewMs && ['approve', 'reject', 'redirect', 'refresh', 'rerecord'].includes(action))
      run.reviewMs = (run.reviewMs ?? 0) + reviewMs
    this.drain()
    this.save()
    if (action === 'approve') this.advanceReviews(run.project)
  }
}
