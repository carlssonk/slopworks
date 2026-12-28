import { Autonomy, type Dispatch } from './autonomy.ts'
import { splitComplete, splitSettings } from './split.ts'
import { approachLead, approachRequest, planApproaches } from './approaches.ts'
import { snapshot } from './team.ts'
import { pinPreferences } from './preferences.ts'
import type { DemoTimings } from './verify.ts'
import { localVisual } from './local-visual.ts'
import { produceStudio } from './studio.ts'
import { interruptStudio } from './studio-contract.ts'
import { pinVisualRepair, repairDefect } from './visual.ts'
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  cpSync,
  existsSync,
  realpathSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { type Run, type State, type Region, type Moment, viewsFor, busy } from '../src/model.ts'
import { approve, clean, connect, validateProject, git } from './git.ts'
import { codex, subscriptionBuilder, type Builder } from './builder.ts'
import { extractMoment } from './providers/moment.ts'
import { attach, connected } from './projects.ts'
import { retryContext, dismiss } from './retry.ts'
import type { RetryEdit } from './decision.ts'
import {
  createComparison,
  finishComparison,
  optionFor,
  produceComparison,
  prepareRetry,
} from './explore.ts'
import { produce } from './pipeline.ts'

export function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).slice(0, 600)
}

export class Store {
  autonomy: Autonomy
  state: State
  file: string
  dir: string
  builder: Builder
  active = new Map<string, AbortController>()
  private waiting = new Map<string, () => void>()
  private extraSlots = 0
  get occupiedSlots() {
    return this.active.size + this.extraSlots
  }
  drain() {
    for (const [id, admit] of this.waiting) {
      if (this.occupiedSlots >= (this.state.parallel ?? 1)) break
      this.waiting.delete(id)
      admit()
    }
  }

  // The objective already owns one slot. Queue the second like any other
  // job, or reuse the first slot if it finishes before capacity opens.
  private async runPair(
    run: Run,
    signal: AbortSignal,
    first: () => Promise<void>,
    second: () => Promise<void>,
  ) {
    signal.throwIfAborted()
    let extra = false
    let ready!: () => void
    const slot = new Promise<void>((resolve) => {
      ready = resolve
    })
    const withdraw = () => {
      if (this.waiting.delete(run.id)) ready()
    }
    const release = () => {
      if (extra) {
        extra = false
        this.extraSlots--
        this.drain()
      } else withdraw()
    }
    this.waiting.set(run.id, () => {
      extra = true
      this.extraSlots++
      ready()
    })
    signal.addEventListener('abort', withdraw, { once: true })
    this.drain()
    // A stop must await both cleanups before releasing the project lock.
    const results = await Promise.allSettled([
      first().finally(release),
      slot.then(second).finally(release),
    ])
    signal.removeEventListener('abort', withdraw)
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
  constructor(dir: string, builder: Builder = codex, now = () => Date.now()) {
    this.dir = dir
    this.builder = builder
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = join(dir, 'state.json')
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { runs: [], projects: [], timeout: 5 }
    for (const run of this.state.runs)
      if (run.visual?.status === 'pending')
        run.visual = { status: 'unavailable', reason: 'provider' }
    for (const run of this.state.runs.filter(busy)) {
      run.status = 'failed'
      delete run.phase
      delete run.repairReason
      interruptStudio(run)
      run.error = 'Slopworks stopped before verification completed.'
      if (run.explore) finishComparison(run, run.error)
    }
    this.autonomy = new Autonomy(this, now)
    this.save()
  }
  get lead() {
    return approachLead({ ...this.state, agent: this.agent }, this.builder)
  }

  async suggestApproaches(project: string, body: unknown, client: AbortSignal) {
    const input = approachRequest.parse(body)
    const p = this.project(project)
    const lead = this.lead
    if (!lead || input.connection !== lead.connection || input.version !== (p.version ?? p.id))
      throw Error('Project or lead settings changed. Reopen the objective.')
    if (p.repository || (p.runner && (p.runner.kind !== 'browser' || p.runner.web)))
      throw Error('Explore needs a local static site or browser project.')
    const key = 'approaches/' + project
    const blocked = () =>
      this.state.runs.some((r) => r.project === project && (busy(r) || r.status === 'review'))
    if (this.autonomy.reserved(project) || this.active.has(key) || blocked())
      throw Error('This project is busy.')
    if (this.occupiedSlots >= (this.state.parallel ?? 1))
      throw Error('All slots are busy. Try again when a slot opens or enter your own approaches.')
    const { base, branch } = clean(p.path)
    validateProject(p, base)
    const controller = new AbortController()
    const signal = AbortSignal.any([
      client,
      controller.signal,
      AbortSignal.timeout(Math.min(this.state.timeout * 60000, 120000)),
    ])
    const book = this.state.preferences?.[project]
    // Planning occupies one slot without creating a run, a Git ref or a review.
    this.active.set(key, controller)
    try {
      const ideas = await planApproaches(
        lead,
        p,
        base,
        input,
        book?.rules.map((r) => r.text) ?? [],
        signal,
      )
      const current = clean(p.path)
      if (
        blocked() ||
        current.base !== base ||
        current.branch !== branch ||
        this.project(project) !== p ||
        this.lead?.profile !== lead.profile ||
        this.state.preferences?.[project] !== book
      )
        throw Error('The project or lead changed. Request fresh approaches.')
      return ideas
    } catch (error) {
      if (signal.aborted)
        throw Error('Planning stopped or timed out. You can still enter your own approaches.')
      throw error
    } finally {
      this.active.delete(key)
      this.drain()
    }
  }
  get studioAvailable() {
    const reviewer = this.state.localReviewer
    return (
      !!this.builder.ask &&
      (!reviewer || (reviewer === (this.state.localAgent ?? 'adapter') && !!this.builder.review))
    )
  }
  get agent() {
    return this.builder === codex ? (this.state.localAgent ?? 'Codex') : 'External agent'
  }
  save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
  configure(id: string, profile: unknown, base: string) {
    const current = this.project(id)
    if (
      this.autonomy.reserved(id) ||
      this.state.runs.some((r) => r.project === id && (busy(r) || r.status === 'review'))
    )
      throw new Error('Finish this project’s pending review before editing its settings.')
    const project = { ...connect(current.path, profile, base), id }
    this.state.projects[this.state.projects.indexOf(current)] = project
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
    for (const run of this.state.runs) {
      if (run.id === id && !run.explore) return run
      if (run.explore?.options.some((option) => option.id === id)) return optionFor(run, id)
    }
    throw Error('Unknown revision.')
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
      mode,
      autonomous,
      directions,
      builders,
      fromOption,
      sample,
      retry,
      region,
      moment,
      refresh,
      rerecord,
      visualRepair,
    }: {
      autonomous?: {
        session: string
        requirements: NonNullable<Run['requirements']>
        preferences: boolean
      }
      mode?: 'solo' | 'studio' | 'explore' | 'split'
      directions?: string[]
      builders?: string[]
      fromOption?: string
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
      this.state.runs.some((r) => r.project === project && busy(r))
    )
      throw new Error('This project is busy.')
    const p = this.project(project)
    const { base, branch } = clean(p.path)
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
    const group = parent ? this.run(parent) : undefined
    const source = fromOption ?? retry?.run.fromOption
    const old = group ? optionFor(group, source) : undefined
    if (group?.explore && group.status !== 'review') throw Error('Comparison is no longer open.')
    if (
      refresh &&
      (!old?.checks?.length ||
        !old.candidate ||
        old.base === base ||
        base === old.candidate ||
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
        !viewsFor(old.recording?.kind).includes(mark.device) ||
        (moment && (!old.recording || region)))
    )
      throw new Error('Choose a single screenshot or recording on a verified revision.')
    if (
      old &&
      (old.project !== project ||
        old.status !== 'review' ||
        (!refresh && old.base !== base) ||
        old.branch !== branch)
    )
      throw new Error('Review no longer current. Start a fresh objective.')
    if (this.state.runs.some((r) => r.project === project && r.status === 'review' && r !== group))
      throw new Error('Finish the open review for this project first.')
    validateProject(p, base)
    const run: Run = {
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
      fromOption: source,
      direction: old?.direction,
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
      status: this.occupiedSlots < (this.state.parallel ?? 1) ? 'building' : 'queued',
    }
    if (autonomous) {
      run.autonomy = autonomous.session
      run.requirements = autonomous.requirements
      if (autonomous.preferences) pinPreferences(this.state, run)
      delete run.localReviewer
    } else {
      pinPreferences(this.state, run)
      pinVisualRepair(this.state, run)
    }
    if (mode === 'explore') {
      if (
        parent ||
        sample ||
        retry ||
        p.repository ||
        (p.runner && (p.runner.kind !== 'browser' || p.runner.web || !this.builder.ask))
      )
        throw Error(
          'Explore needs a local static site or a browser project with a planning connection.',
        )
      run.explore = createComparison(run, directions, this.state.localAgent, builders)
    }
    if (mode === 'split' && (parent || retry)) throw Error('Start Split from a new objective.')
    if (mode === 'split' || mode === 'studio' || old?.studio || retry?.run.studio) {
      const prior = retry && !retry.edit ? retry.run : refresh || rerecord ? old : undefined
      if (
        p.runner?.kind !== 'browser' ||
        p.runner.web ||
        p.repository ||
        sample ||
        visualRepair ||
        !this.builder.ask
      )
        throw Error(
          'Studio needs a local browser project with editable files and a planning connection.',
        )
      if (
        prior?.studio &&
        (prior.studio.localAgent !== this.state.localAgent ||
          prior.provider !== this.agent ||
          prior.localReviewer !== this.state.localReviewer)
      )
        throw Error('Studio connection changed. Restore the original agents to retry this review.')
      if (
        retry &&
        !retry.edit &&
        this.state.runs.some((r) => r.retryOf === retry.run.id && r.studio)
      )
        throw Error('Use the latest Studio attempt to retry.')
      run.localReviewer = this.state.localReviewer
      if (!this.studioAvailable)
        throw Error('Studio needs visual review off or on the same connection as the builder.')
      run.studio = {
        ...snapshot({ ...this.state, agent: this.agent }, prior?.studio),
        localAgent: this.state.localAgent,
        assignments: [],
        brief: prior?.studio?.brief,
        correction: prior?.studio?.correction,
      }
      if (mode === 'split' || retry?.run.studio?.split || prior?.studio?.split) {
        const previous = prior?.studio?.split
        run.studio.split = previous
          ? structuredClone(previous)
          : splitSettings(builders ?? retry?.run.studio?.split?.builders, this.builder !== codex)
        if (previous) {
          delete run.studio.split.soloReason
          for (const part of run.studio.split.plan?.parts ?? []) {
            if (part.state !== 'ready') {
              part.state = 'waiting'
              delete part.error
            }
          }
        }
      }
      if (prior) {
        run.preferences = prior.preferences
        run.feature = prior.feature
        run.autoVisualRepair = prior.autoVisualRepair
        run.timeout = prior.timeout
        if (prior.repaired) run.repaired = true
      }
    }
    if (run.status === 'building') this.active.set(run.id, new AbortController())
    this.state.runs.unshift(run)
    this.save()
    return run
  }
  private async reviewVisuals(run: Run, dir: string, timings: DemoTimings) {
    const reviewer = run.localReviewer!
    const agent = this.state.localAgent
    const signal = AbortSignal.timeout(180000)
    const adapter = reviewer === 'adapter' ? this.builder : subscriptionBuilder(reviewer)
    run.visual = await localVisual(run, dir, timings, adapter, signal)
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
    if (run.explore && (run.explore.started || this.waiting.has(run.id)))
      throw Error('Comparison already dispatched.')
    if (run.studio && (run.studio.started || this.waiting.has(run.id)))
      throw new Error('Studio run already dispatched.')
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
    if (run.studio) run.studio.started = Date.now()
    if (run.explore) run.explore.started = Date.now()
    const p = dispatch?.project ?? this.project(run.project)
    const signal = dispatch
      ? AbortSignal.any([controller.signal, dispatch.signal])
      : controller.signal
    const timer = setTimeout(
      () => controller.abort('Time limit reached.'),
      (run.timeout ?? this.state.timeout) * 60000,
    )
    try {
      signal.throwIfAborted()
      if (waited) {
        const { base, branch } = clean(p.path)
        if (base !== run.base || branch !== run.branch)
          throw new Error('The project branch changed while queued. Start again.')
      }
      const owner = run.parent ? this.run(run.parent) : undefined
      const parent = owner ? optionFor(owner, run.fromOption) : undefined
      const dir = join(this.dir, run.id)
      let image: string | undefined
      if (parent && run.visualRepair && run.resume !== 'verification')
        image = resolve(this.dir, parent.id, run.visualRepair.view + '-after.png')
      if (parent && run.region)
        image = resolve(this.dir, parent.id, run.region.device + '-after.png')
      if (parent && run.moment && (run.studio || run.resume !== 'verification')) {
        mkdirSync(dir, { recursive: true })
        image = await extractMoment(
          resolve(this.dir, parent.id, run.moment.device + '-after.webm'),
          join(dir, 'feedback.png'),
          run.moment,
          signal,
        )
      }
      const snapshot = run.studio ?? run.explore
      const localAgent = snapshot ? snapshot.localAgent : this.state.localAgent
      const builder: Builder =
        dispatch?.builder ??
        (run.provider === 'Sample' && !run.rerecord
          ? async () =>
              exampleEdits ?? {
                'site/style.css': readFileSync(resolve('sample/editorial.css'), 'utf8'),
              }
          : this.builder === codex && localAgent
            ? subscriptionBuilder(localAgent)
            : this.builder)
      const forRole = (role: 'Atlas' | 'Mika' | 'Scout') => {
        const key = run.studio?.team?.[role].connection
        return this.builder === codex && (key === 'Codex' || key === 'Claude Code')
          ? subscriptionBuilder(key)
          : builder
      }
      if (run.explore) {
        const reviewer = run.localReviewer
        await produceComparison(
          p,
          run,
          this.dir,
          signal,
          builder,
          reviewer
            ? reviewer === 'adapter'
              ? this.builder
              : subscriptionBuilder(reviewer)
            : undefined,
          () => this.save(),
          (first, second) => this.runPair(run, signal, first, second),
        )
        return
      }
      const forPart = (index: number) => {
        const key = run.studio!.split!.builders[index]
        if (key === 'default') return forRole('Mika')
        if (this.builder !== codex) throw Error('Split connection unavailable.')
        return subscriptionBuilder(key)
      }
      const timings = run.studio
        ? await produceStudio(
            p,
            run,
            parent,
            dir,
            signal,
            forRole('Mika'),
            image,
            () => this.save(),
            () => !!this.state.autoVisualRepair && this.state.localReviewer === run.localReviewer,
            undefined,
            { lead: forRole('Atlas'), reviewer: forRole('Scout'), visual: builder },
            run.studio.split
              ? {
                  builders: [forPart(0), forPart(1)],
                  schedule: (first, second) => this.runPair(run, signal, first, second),
                }
              : undefined,
          )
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
      dispatch?.check()
      if (owner) {
        if (owner.explore) owner.explore.chosen = run.fromOption
        owner.status = 'revised'
      }
      run.status = 'review'
      if (run.localReviewer && !run.studio) {
        run.visual = { status: 'pending' }
        void this.reviewVisuals(run, dir, timings).catch(() =>
          console.warn('Could not save visual review.'),
        )
      }
    } catch (e) {
      run.error = signal.aborted ? String(signal.reason) : errorText(e)
      const cancelled = signal.reason === 'Stopped by you.'
      run.status = 'failed'
      if (run.explore) finishComparison(run, run.error)
      if (cancelled && run.status === 'failed') run.status = 'cancelled'
    } finally {
      delete run.phase
      if (run.status !== 'failed' && !run.explore) delete run.requirements
      delete run.repairReason
      if (run.studio) run.studio.ended = Date.now()
      clearTimeout(timer)
      this.active.delete(run.id)
      this.drain()
      this.save()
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
    option?: string,
  ) {
    if ((region || moment) && action !== 'redirect')
      throw new Error('Only redirects can include a selection.')
    const run = this.run(id)
    if (option && !run.explore) throw Error('Unexpected alternative.')
    if (action === 'dismiss') {
      dismiss(run)
      this.save()
      return
    }
    if (action === 'retry') {
      if (run.autonomy) throw Error('Start a new session or create a manual objective.')
      if (run.explore) {
        if (
          edit ||
          this.state.runs.some(
            (r) => r !== run && r.project === run.project && (busy(r) || r.status === 'review'),
          )
        )
          throw Error('This comparison cannot be retried.')
        prepareRetry(run, this.project(run.project), this.agent, this.state, option)
        void this.execute(run)
        this.save()
        return
      }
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
        if (run.explore?.options.some((o) => o.status === 'review'))
          finishComparison(run, 'Retry cancelled.')
        interruptStudio(run)
        this.waiting.get(id)?.()
        this.waiting.delete(id)
        this.save()
      } else this.active.get(id)?.abort('Stopped by you.')
      return
    }
    if (run.status !== 'review' || this.state.runs.some((r) => r.parent === id && busy(r)))
      throw new Error('This review is not available.')
    const selected = action === 'reject' ? run : optionFor(run, option)
    if (action === 'approve') {
      if (run.studio?.split && (!splitComplete(run) || run.studio.review?.verdict !== 'pass'))
        throw Error('Only a verified integrated result can be approved.')
      if (
        run.studio &&
        (run.studio.reviewedSha !== run.candidate ||
          !run.studio.review ||
          run.studio.review.verdict === 'incomplete')
      )
        throw Error('Studio review is incomplete.')
      approve(this.project(run.project), selected)
      if (run.explore) run.explore.chosen = selected.id
      run.status = 'approved'
    } else if (action === 'reject' && reason) {
      run.reason = reason
      run.status = 'rejected'
    } else if (action === 'rerecord') {
      const next = this.start(run.project, run.goal, run.criteria, id, run.feedback, {
        rerecord: true,
        fromOption: option,
      })
      void this.execute(next)
    } else if (action === 'refresh') {
      const next = this.start(run.project, run.goal, run.criteria, id, undefined, {
        refresh: true,
        fromOption: option,
      })
      void this.execute(next)
    } else if (action === 'redirect' && reason) {
      const next = this.start(run.project, run.goal, run.criteria, id, reason, {
        region,
        moment,
        fromOption: option,
      })
      void this.execute(next)
    } else throw new Error('A reason is required.')
    this.save()
  }
}
