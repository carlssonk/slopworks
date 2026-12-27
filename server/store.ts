import { pinPreferences } from './preferences.ts'
import type { DemoTimings } from './verify.ts'
import { visualSheet } from './providers/visual.ts'
import { assessVisual, visualPacket, pinVisualRepair, repairDefect } from './visual.ts'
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
import { produce } from './pipeline.ts'

export function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).slice(0, 600)
}

export class Store {
  state: State
  file: string
  dir: string
  builder: Builder
  active = new Map<string, AbortController>()
  private waiting = new Map<string, () => void>()
  drain() {
    for (const [id, resume] of this.waiting) {
      if (this.active.size >= (this.state.parallel ?? 1)) break
      this.waiting.delete(id)
      this.active.set(id, new AbortController())
      this.run(id).status = 'building'
      resume()
    }
  }
  constructor(dir: string, builder: Builder = codex) {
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
      run.error = 'Slopworks stopped before verification completed.'
    }
    this.save()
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
    if (this.state.runs.some((r) => r.project === id && (busy(r) || r.status === 'review')))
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
      sample,
      retry,
      region,
      moment,
      refresh,
      rerecord,
      visualRepair,
    }: {
      visualRepair?: Run['visualRepair']
      rerecord?: boolean
      refresh?: boolean
      sample?: boolean
      retry?: { run: Run; edit?: RetryEdit }
      region?: Region
      moment?: Moment
    } = {},
  ) {
    if (this.state.runs.some((r) => r.project === project && busy(r)))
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
    const old = parent ? this.run(parent) : undefined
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
    if (this.state.runs.some((r) => r.project === project && r.status === 'review' && r !== old))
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
      status: this.active.size < (this.state.parallel ?? 1) ? 'building' : 'queued',
    }
    pinPreferences(this.state, run)
    pinVisualRepair(this.state, run)
    if (run.status === 'building') this.active.set(run.id, new AbortController())
    this.state.runs.unshift(run)
    this.save()
    return run
  }
  private async reviewVisuals(run: Run, dir: string, timings: DemoTimings) {
    const reviewer = run.localReviewer!
    const agent = this.state.localAgent
    const signal = AbortSignal.timeout(180000)
    let captured = false
    try {
      const sheet = await visualSheet(
        dir,
        run,
        AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        timings,
      )
      captured = true
      const adapter = reviewer === 'adapter' ? this.builder : subscriptionBuilder(reviewer)
      if (!adapter.review) throw new Error('Unsupported visual reviewer')
      const edits = await adapter.review(visualPacket(run, sheet.image), signal)
      signal.throwIfAborted()
      run.visual = assessVisual(edits, sheet.code)
    } catch {
      run.visual = {
        status: 'unavailable',
        reason: signal.aborted ? 'timeout' : captured ? 'provider' : 'capture',
      }
    }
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
  async execute(run: Run, exampleEdits?: Record<string, string>) {
    const waited = run.status === 'queued'
    if (waited) {
      await new Promise<void>((resume) => {
        this.waiting.set(run.id, resume)
        this.drain()
      })
      if (run.status === 'cancelled') return
    }
    const controller = this.active.get(run.id)
    if (!controller) throw new Error('Run not scheduled.')
    const p = this.project(run.project)
    const signal = controller.signal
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
      const parent = run.parent ? this.run(run.parent) : undefined
      const dir = join(this.dir, run.id)
      let image: string | undefined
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
      const builder: Builder =
        run.provider === 'Sample' && !run.rerecord
          ? async () =>
              exampleEdits ?? {
                'site/style.css': readFileSync(resolve('sample/editorial.css'), 'utf8'),
              }
          : this.builder === codex && this.state.localAgent
            ? subscriptionBuilder(this.state.localAgent)
            : this.builder
      const timings = await produce(p, run, parent, dir, signal, builder, image, async (phase) => {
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
      if (parent) parent.status = 'revised'
      run.status = 'review'
      if (run.localReviewer) {
        run.visual = { status: 'pending' }
        void this.reviewVisuals(run, dir, timings).catch(() =>
          console.warn('Could not save visual review.'),
        )
      }
    } catch (e) {
      run.error = signal.aborted ? String(signal.reason) : errorText(e)
      run.status = signal.reason === 'Stopped by you.' ? 'cancelled' : 'failed'
    } finally {
      delete run.phase
      if (run.status !== 'failed') delete run.requirements
      delete run.repairReason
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
      if (run.status === 'queued') {
        run.status = 'cancelled'
        this.waiting.get(id)?.()
        this.waiting.delete(id)
        this.save()
      } else this.active.get(id)?.abort('Stopped by you.')
      return
    }
    if (run.status !== 'review' || this.state.runs.some((r) => r.parent === id && busy(r)))
      throw new Error('This review is not available.')
    if (action === 'approve') {
      approve(this.project(run.project), run)
      run.status = 'approved'
    } else if (action === 'reject' && reason) {
      run.reason = reason
      run.status = 'rejected'
    } else if (action === 'rerecord') {
      const next = this.start(run.project, run.goal, run.criteria, id, run.feedback, {
        rerecord: true,
      })
      void this.execute(next)
    } else if (action === 'refresh') {
      const next = this.start(run.project, run.goal, run.criteria, id, undefined, { refresh: true })
      void this.execute(next)
    } else if (action === 'redirect' && reason) {
      const next = this.start(run.project, run.goal, run.criteria, id, reason, { region, moment })
      void this.execute(next)
    } else throw new Error('A reason is required.')
    this.save()
  }
}
