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
import { approve, clean, connect, getContract, git, propose } from './git.ts'
import { codex, type Builder } from './builder.ts'
import { extractMoment } from './providers/moment.ts'
import { verify } from './verify.ts'

export function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).slice(0, 600)
}

export class Store {
  state: State
  file: string
  dir: string
  builder: Builder
  current?: { id: string; controller: AbortController }
  constructor(dir: string, builder: Builder = codex) {
    this.dir = dir
    this.builder = builder
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = join(dir, 'state.json')
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { runs: [], projects: [], timeout: 5 }
    for (const run of this.state.runs.filter(busy)) {
      run.status = 'failed'
      run.error = 'Slopworks stopped before verification completed.'
    }
    this.save()
  }
  get agent() {
    return this.builder === codex ? 'Codex' : 'External agent'
  }
  save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
  reload(id: string) {
    const project = this.project(id)
    if (this.state.runs.some((r) => r.project === id && (busy(r) || r.status === 'review')))
      throw new Error('Finish this project’s pending review before reloading its settings.')
    const contract = getContract(project.path, clean(project.path).base)
    delete project.runner
    Object.assign(project, contract)
    this.save()
    return project
  }
  add(path: string) {
    const project = connect(path)
    if (this.state.projects.some((p) => p.path === project.path))
      throw new Error('Already connected.')
    this.state.projects.push(project)
    this.save()
    return project
  }
  async sample() {
    const path = join(this.dir, 'fjord')
    if (!this.state.projects.length) {
      if (!existsSync(path)) {
        mkdirSync(path)
        cpSync(resolve('sample/site'), join(path, 'site'), { recursive: true })
        cpSync(resolve('sample/.slopworks'), join(path, '.slopworks'), { recursive: true })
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
    const project = this.state.projects.find((p) => p.id === id)
    if (!project) throw new Error('Unknown project.')
    return project
  }
  start(
    project: string,
    goal: string,
    criteria: string,
    parent?: string,
    feedback?: string,
    { sample, region, moment }: { sample?: boolean; region?: Region; moment?: Moment } = {},
  ) {
    if (this.current) throw new Error('The local runner is busy.')
    const p = this.project(project)
    const { base, branch } = clean(p.path)
    const old = parent ? this.run(parent) : undefined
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
        old.base !== base ||
        old.branch !== branch)
    )
      throw new Error('Review no longer current. Start a fresh objective.')
    if (this.state.runs.some((r) => r.project === project && r.status === 'review' && r !== old))
      throw new Error('Finish the open review for this project first.')
    const contract = getContract(p.path, base)
    if (JSON.stringify(contract.editable) !== JSON.stringify(p.editable))
      throw new Error('The file list changed. Reload settings in Projects before continuing.')
    if (JSON.stringify(contract.runner) !== JSON.stringify(p.runner))
      throw new Error('The runner changed. Reload settings in Projects before continuing.')
    Object.assign(p, contract)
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
      provider: sample ? 'Sample' : this.agent,
      time: Date.now(),
      status: 'building',
    }
    this.current = { id: run.id, controller: new AbortController() }
    this.state.runs.unshift(run)
    this.save()
    return run
  }
  async execute(run: Run, exampleEdits?: Record<string, string>) {
    const active = this.current
    if (!active || active.id !== run.id) throw new Error('Run not scheduled.')
    const p = this.project(run.project)
    const signal = active.controller.signal
    const timer = setTimeout(
      () => active.controller.abort('Time limit reached.'),
      this.state.timeout * 60000,
    )
    try {
      const parent = run.parent ? this.run(run.parent) : undefined
      const start = parent?.candidate ?? run.base
      const dir = join(this.dir, run.id)
      let image: string | undefined
      if (parent && run.region)
        image = resolve(this.dir, parent.id, run.region.device + '-after.png')
      if (parent && run.moment) {
        mkdirSync(dir, { recursive: true })
        image = await extractMoment(
          resolve(this.dir, parent.id, run.moment.device + '-after.webm'),
          join(dir, 'feedback.png'),
          run.moment,
          signal,
        )
      }
      const updates =
        run.provider === 'Sample'
          ? (exampleEdits ?? {
              'site/style.css': readFileSync(resolve('sample/editorial.css'), 'utf8'),
            })
          : await this.builder(p, run, start, signal, image)
      signal.throwIfAborted()
      run.candidate = propose(p, run, start, updates)
      run.diff = git(p.path, 'diff', '--no-ext-diff', '--no-textconv', run.base, run.candidate)
      run.status = 'verifying'
      this.save()
      run.checks = await verify(p, run, dir, signal)
      signal.throwIfAborted()
      if (parent) parent.status = 'revised'
      run.status = 'review'
    } catch (e) {
      run.error = signal.aborted ? String(signal.reason) : errorText(e)
      run.status = signal.reason === 'Stopped by you.' ? 'cancelled' : 'failed'
    } finally {
      clearTimeout(timer)
      this.current = undefined
      this.save()
    }
  }
  decide(
    id: string,
    action: 'approve' | 'reject' | 'redirect' | 'cancel',
    reason: string,
    region?: Region,
    moment?: Moment,
  ) {
    if ((region || moment) && action !== 'redirect')
      throw new Error('Only redirects can include a selection.')
    const run = this.run(id)
    if (action === 'cancel' && this.current?.id === id) {
      this.current.controller.abort('Stopped by you.')
      return
    }
    if (run.status !== 'review' || (this.current && this.run(this.current.id).parent === id))
      throw new Error('This review is not available.')
    if (action === 'approve') {
      approve(this.project(run.project), run)
      run.status = 'approved'
    } else if (action === 'reject' && reason) {
      run.reason = reason
      run.status = 'rejected'
    } else if (action === 'redirect' && reason) {
      const next = this.start(run.project, run.goal, run.criteria, id, reason, { region, moment })
      void this.execute(next)
    } else throw new Error('A reason is required.')
    this.save()
  }
}
