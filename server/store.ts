import { localCapabilities } from './capabilities.ts'
import { executeTask } from './execute.ts'
import {
  answered,
  approved,
  assertScope,
  checkFeedback,
  checkReview,
  interrupted,
  recordReviewTime,
  createTask,
  directTask,
  delivered,
  rejectReview,
  revisionInput,
  replyInput,
  retryInput,
  type TaskOptions,
} from './tasks.ts'
import { hasMedia } from '../src/verification.ts'
import { retainLinks } from './links.ts'
import { localPins, approveAll, preflight } from './multi.ts'
import { repoNames, projectFull } from '../src/model.ts'
import { restoreHistory } from './history.ts'
import { sources, validateChanges } from './git.ts'
import { resolveDependencies } from './review-queue.ts'
import { inspectProject } from './inspect.ts'
import { Screenshots } from './screenshots.ts'
import { availableParallelism, tmpdir } from 'node:os'
import { refineRequest } from './objective.ts'
import {
  canPlan,
  checkOpinion,
  preferencesFor,
  previewable,
  inspectionMinutes,
} from './inspection.ts'
import { type SecondOpinion } from '../src/model.ts'
import { Autonomy, type Dispatch } from './autonomy.ts'
import { promotion as promote, recheckIdea, linkIdea, type Promotion } from './backlog.ts'
import { measured } from './meter.ts'
import { keepRegressions, regression } from './proof.ts'
import type { DemoTimings } from './verify.ts'
import { localVisual } from './local-visual.ts'
import { repairDefect } from './visual.ts'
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
import { type Run, type State, type Region, type Moment, busy } from '../src/model.ts'
import { approve, reviewHead, clean, connect, validateProject, git } from './git.ts'
import { codex, codexBuilder, subscriptionBuilder, type Builder, type Threads } from './builder.ts'
import { Answered, Conversations, type Thread } from './conversations.ts'
import { attach, connected, preserveBuildProfiles } from './projects.ts'
import { Live } from './live.ts'
import { recordPrompts } from './prompts.ts'
import { nativeInstructions } from './native.ts'
import { continuedInstructions } from './cli-prompt.ts'
import { layered } from '../src/layers.ts'
import { dismiss } from './retry.ts'
import type { PromptPreview } from '../src/Prompts.tsx'
import type { decision, RetryEdit } from './decision.ts'

export function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).slice(0, 600)
}

export class Store {
  autonomy: Autonomy
  state: State
  file: string
  dir: string
  builder: Builder
  screenshots = new Screenshots()
  private conversations: Conversations
  live = new Live()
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
    this.conversations = new Conversations(dir)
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
    for (const run of this.state.runs.filter(busy))
      interrupted(this.state, run, 'failed', 'Slopworks stopped before verification completed.')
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
      AbortSignal.timeout(inspectionMinutes(this.state.timeout) * 60000),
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
    if (this.builder !== codex)
      throw Error('Choose a different local reviewer for a verified change.')
    const check = () => {
      checkOpinion(this.state, run, input)
      if (
        this.project(run.project) !== p ||
        (run.repositories ? preflight(p, run).applied > 0 : reviewHead(p, run).base !== run.base)
      )
        throw Error('This review has changed. Reopen Checks.')
    }
    check()
    return this.prepare('opinion/' + id, client, async (signal) => {
      const result = await inspectProject(p, run.base, { kind: 'opinion', input, id }, signal, {
        builder: measured(subscriptionBuilder(input.agent), run),
        dir: join(this.dir, id),
        review: run,
        check,
      })
      signal.throwIfAborted()
      check()
      run.secondOpinion = result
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
      const { checks } = await inspectProject(project, base, { kind: 'test' }, signal)
      if (clean(project.path).base !== base) throw Error('Project changed. Inspect it again.')
      return { base, checks }
    })
  }
  async previewApp(project: string, version: string, agent: string, client: AbortSignal) {
    const p = this.project(project)
    previewable(p)
    const unavailable = () =>
      this.project(project) !== p ||
      version !== (p.version ?? p.id) ||
      agent !== this.agent ||
      !canPlan(
        this.state,
        p,
        localCapabilities(this.builder),
        this.autonomy.reserved(project),
        'preview',
      )
    if (unavailable()) throw Error('Project or agent unavailable. Reopen the task.')
    const { base } = clean(p.path)
    validateProject(p, base)
    return this.prepare('preview/' + project, client, async (signal) => {
      const { image } = await inspectProject(p, base, { kind: 'preview' }, signal)
      if (!image || unavailable() || clean(p.path).base !== base)
        throw Error('Project changed. Preview the app again.')
      return this.screenshots.keep({ project: p, base, agent, image })
    })
  }
  async refine(project: string, body: unknown, client: AbortSignal) {
    const input = refineRequest.parse(body)
    const p = this.project(project)
    const version = p.version ?? p.id
    const agent = this.agent
    const known = this.conversations.chat(input.conversation, project, version, agent)
    const thread: Thread = { from: known?.id, spent: known?.spent }
    const planner = this.localBuilder({ chat: input.message ? thread : undefined })
    const blocked = () =>
      !canPlan(
        this.state,
        p,
        localCapabilities(this.builder),
        this.autonomy.reserved(project),
        'refine',
      )
    if (input.agent !== this.agent || input.version !== (p.version ?? p.id) || blocked())
      throw Error('Project or agent unavailable. Reopen the task.')
    const { base, branch } = clean(p.path)
    if (input.contextBase && input.contextBase !== base)
      throw Error('Project changed. Refresh the project context.')
    validateProject(p, base)
    const book = this.state.preferences?.[project]
    const memory = this.state.memory?.[project]
    return this.prepare('refine/' + project, client, async (signal) => {
      const result = await this.live.watch('chat/' + project, () =>
        inspectProject(
          p,
          base,
          { kind: 'refine', input, preferences: preferencesFor(this.state, project) },
          signal,
          {
            builder: planner,
            chat: this.builder === codex ? { thread, known } : undefined,
            image: async () => this.screenshots.get(input.screenshot!, p, this.agent, base),
            check: () => {
              if (
                this.project(project) !== p ||
                blocked() ||
                this.state.memory?.[project] !== memory ||
                this.state.preferences?.[project] !== book ||
                (input.screenshot && clean(p.path).base !== base)
              )
                throw Error('Project changed. Request a fresh draft.')
            },
          },
        ),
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
      if (thread.id) {
        const { evidence, screenshot } = input
        const goal = result.goal || input.goal
        const { id, spent } = thread
        const chat = { agent, id, spent, project, version, evidence, screenshot, goal }
        return {
          ...result,
          base,
          conversation: this.conversations.keepChat(input.conversation, chat),
        }
      }
      return { ...result, base }
    })
  }
  // Only the built-in CLIs can continue a conversation.
  private localBuilder(threads?: Threads) {
    if (this.builder !== codex) return this.builder
    const { localAgent } = this.state
    return localAgent ? subscriptionBuilder(localAgent, threads) : codexBuilder(undefined, threads)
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
    project.extras = current.extras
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
    options: Omit<TaskOptions, 'parent' | 'feedback' | 'proposed'> & {
      repositories?: string[]
      promotion?: Promotion
      sample?: boolean
    } = {},
  ) {
    const p = this.project(project)
    if (this.autonomy.reserved(project)) throw Error('This project is busy.')
    const { retry, reply, promotion, sample, repositories: scope } = options
    const old = parent ? this.run(parent) : undefined
    const previous = retry?.run ?? reply?.run ?? old
    assertScope(p, previous, options.version)
    const repositories = localPins(p, scope ?? previous?.repositories?.map((r) => r.id))
    const { base, branch } = repositories?.[0] ?? clean(p.path)
    if (!repositories) validateProject(p, base)
    if (
      options.rerecord &&
      old &&
      (git(p.path, 'rev-parse', (old.refNamespace ?? 'refs/frame/') + old.id) !== old.candidate ||
        git(p.path, 'rev-parse', old.candidate + '^') !== base)
    )
      throw Error('Cannot record this revision.')
    if (promotion && (!this.builder.ask || old || retry || reply || options.autonomous || sample))
      throw Error('Choose a connection with a browser planner.')
    const proposed = promotion && promote(promotion, p, this.agent, branch)
    if (proposed) {
      if (repositories) {
        const src = proposed.idea.file
        const rev = repositories.find((r) => src.startsWith(r.key + '/') && !r.readOnly)
        const repo = repoNames(p).find((r) => r.id === rev?.id)
        if (!rev || !repo) throw Error('Idea source changed.')
        const file = src.slice(rev.key.length + 1)
        recheckIdea(proposed.idea, {
          [src]: sources({ ...repo, editable: [file] }, rev.base)[file],
        })
      } else recheckIdea(proposed.idea, sources({ ...p, editable: [proposed.idea.file] }, base))
    }
    const run = createTask(
      this.state,
      p,
      { base, branch, repositories },
      {
        provider: sample ? 'Sample' : this.agent,
        planner: !!this.builder.ask,
        workspace: sample ? undefined : localCapabilities(this.builder).workspace,
      },
      { ...options, goal, criteria, feedback, parent: old, proposed },
    )
    if (this.builder === codex && run.layers)
      this.conversations.link(run, {
        parent: old,
        retry: retry?.run,
        edited: !!retry?.edit,
        reply: reply?.run,
        chat: this.conversations.chat(options.conversation, project, p.version ?? p.id, this.agent),
      })
    if (options.screenshot) this.screenshots.stage(options.screenshot, run, p)
    if (
      !run.waitFor &&
      !projectFull(this.state, p) &&
      this.occupiedSlots < (this.state.parallel ?? 1)
    )
      run.status = 'building'
    if (run.status === 'building') this.active.set(run.id, new AbortController())
    if (promotion) linkIdea(promotion.group, run.id)
    this.state.runs.unshift(run)
    this.save()
    return run
  }
  // What starting this task now would send. Nothing is saved or started.
  prompt(value: unknown): PromptPreview {
    const { project, goal, criteria, repositories: scope, ...options } = directTask(value)
    const p = this.project(project)
    if (!this.builder.native && this.builder !== codex)
      throw Error(
        'Your builder receives source files with the prompt. Open Activity after the run.',
      )
    const repositories = localPins(p, scope)
    const { base, branch } = repositories?.[0] ?? clean(p.path)
    const run = createTask(
      // Other tasks and reviews can delay this one, but do not change its prompt.
      { ...this.state, runs: this.state.runs.filter((r) => r.id === options.waitFor) },
      p,
      { base, branch, repositories },
      {
        provider: this.agent,
        planner: !!this.builder.ask,
        workspace: localCapabilities(this.builder).workspace,
      },
      { ...options, goal, criteria },
    )
    run.screenshots = !!options.screenshot || undefined
    const version = p.version ?? p.id
    const continued = !!(
      this.builder === codex &&
      run.layers &&
      this.conversations.chat(options.conversation, project, version, this.agent)
    )
    return {
      prompt: continued ? continuedInstructions(p, run) : nativeInstructions(p, run),
      continued,
      image: !!run.screenshots,
      later: [
        ...(p.shareRuntime ? ['output of the original app.'] : []),
        ...(layered(run, 'criteria') ? ['the acceptance criteria.'] : []),
      ],
    }
  }
  private async reviewVisuals(run: Run, dir: string, timings: DemoTimings) {
    const reviewer = run.localReviewer!
    const agent = this.state.localAgent
    const signal = AbortSignal.timeout(180000)
    const adapter = reviewer === 'adapter' ? this.builder : subscriptionBuilder(reviewer)
    run.visual = await recordPrompts(
      this.dir,
      run,
      () => localVisual(run, dir, timings, measured(adapter, run), signal),
      () => 'Visual review',
    )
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
    const p = dispatch?.project ?? run.buildProfile ?? structuredClone(this.project(run.project))
    const signal = dispatch
      ? AbortSignal.any([controller.signal, dispatch.signal])
      : controller.signal
    const budget = (run.timeout ?? this.state.timeout) * 60000
    const deadline = Date.now() + budget
    const timer = setTimeout(() => controller.abort('Time limit reached.'), budget)
    let previewDir: string | undefined
    const thread = this.conversations.start(run, this.agent)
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
      const rawBuilder: Builder =
        dispatch?.builder ??
        (run.provider === 'Sample' && !run.rerecord
          ? async () =>
              exampleEdits ?? {
                'site/style.css': readFileSync(resolve('sample/editorial.css'), 'utf8'),
              }
          : this.localBuilder({ build: thread }))
      const builder = dispatch || run.provider === 'Sample' ? rawBuilder : measured(rawBuilder, run)
      const timings = await this.live.watch('run/' + run.id, () =>
        recordPrompts(this.dir, run, () =>
          executeTask({
            project: p,
            run,
            parent,
            dir,
            signal,
            builder,
            deadline,
            original: image,
            artifact: async (name) => resolve(this.dir, parent!.id, name),
            transition: async () => this.save(),
            check: dispatch?.check,
          }),
        ),
      )
      delivered(run, parent)
      if (hasMedia(run) && run.localReviewer) {
        run.visual = { status: 'pending' }
        void this.reviewVisuals(run, dir, timings).catch(() =>
          console.warn('Could not save visual review.'),
        )
      }
    } catch (e) {
      // An automatic visual repair is not a conversation with the owner.
      if (e instanceof Answered && !signal.aborted && !run.visualRepair && !dispatch)
        answered(run, e.answer)
      else
        interrupted(
          this.state,
          run,
          signal.reason === 'Stopped by you.' ? 'cancelled' : 'failed',
          signal.aborted ? String(signal.reason) : errorText(e),
        )
    } finally {
      if (previewDir) rmSync(previewDir, { force: true, recursive: true })
      clearTimeout(timer)
      this.conversations.finish(run, run.provider, thread, this.state.runs)
      this.active.delete(run.id)
      this.drain()
      this.save()
      this.advanceReviews(run.project)
    }
  }
  decide(
    id: string,
    action: import('zod').infer<typeof decision>['action'],
    reason: string,
    region?: Region,
    moment?: Moment,
    edit?: RetryEdit,
    saveCheck?: boolean,
    reviewMs?: number,
  ) {
    checkFeedback(action, region, moment)
    const run = this.run(id)
    if (action === 'dismiss') {
      dismiss(run)
      this.drain()
      this.save()
      return
    }
    if (action === 'reply') {
      const { parent, goal, criteria, feedback, ...options } = replyInput(
        run,
        run.parent ? this.run(run.parent) : undefined,
        reason,
      )
      void this.execute(this.start(run.project, goal, criteria, parent?.id, feedback, options))
      return
    }
    if (action === 'retry') {
      const { parent, goal, criteria, feedback, ...options } = retryInput(
        run,
        run.parent ? this.run(run.parent) : undefined,
        edit,
      )
      const next = this.start(run.project, goal, criteria, parent?.id, feedback, {
        ...options,
        sample: !edit && run.provider === 'Sample',
      })
      void this.execute(next)
      return
    }
    if (action === 'cancel' && busy(run)) {
      if (run.autonomy) this.autonomy.stopRun(run)
      if (run.status === 'queued') {
        interrupted(this.state, run, 'cancelled', 'Stopped by you.')
        this.waiting.get(id)?.()
        this.waiting.delete(id)
        this.drain()
        this.save()
        this.advanceReviews(run.project)
      } else this.active.get(id)?.abort('Stopped by you.')
      return
    }
    if (this.autonomy.reserved(run.project)) throw Error('This review is not available.')
    checkReview(this.state, run, action, saveCheck)
    const selected = run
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
      approved(this.state, target, run, saved)
    } else if (action === 'reject') rejectReview(run, reason)
    else if (action === 'rerecord' || action === 'refresh' || action === 'redirect') {
      const { parent, goal, criteria, feedback, ...options } = revisionInput(
        run,
        action,
        reason,
        region,
        moment,
      )
      const next = this.start(run.project, goal, criteria, parent!.id, feedback, options)
      void this.execute(next)
    } else throw Error('A reason is required.')
    // A decision supersedes any advisory request, including in another tab.
    this.active.get('opinion/' + id)?.abort()
    recordReviewTime(run, reviewMs)
    this.drain()
    this.save()
    if (action === 'approve') this.advanceReviews(run.project)
  }
}
