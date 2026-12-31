import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  copyFileSync,
  constants,
} from 'node:fs'
import { join } from 'node:path'
import { busy, type Run, type State } from '../src/model.ts'
import { attach, connected } from './projects.ts'
import { approve, connect, localPin } from './git.ts'
import { verifyReview, approveAll } from './multi.ts'
import { restoreHistory } from './history.ts'
import { retainLinks } from './links.ts'
import { keepRegressions, rememberCheck, regression } from './proof.ts'
import { startReview, submission, lookup, fail, decide, deliver, sources } from './reviews.ts'
import { decision } from './decision.ts'
import { progress } from '../src/autopilot.ts'
import { control, controlAutopilot, pushAutopilot } from './autopilot.ts'

export class Store {
  // Session identifiers are local CLI state. Never include these in the feed.
  state: State & { taskSessions?: Record<string, string> }
  file: string
  version = crypto.randomUUID()
  onReview?: (run: Run, event: 'verified' | 'cancel' | 'approve' | 'reject' | 'feedback') => void
  active = new Map<string, AbortController>()
  constructor(public dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = join(dir, 'state.json')
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { runs: [], projects: [], timeout: 5 }
    const { changed } = restoreHistory(this.state)
    if (changed) {
      const backup = join(dir, 'history-before-review-only.json')
      if (!existsSync(backup)) copyFileSync(this.file, backup, constants.COPYFILE_EXCL)
    }
    for (const run of this.state.runs.filter(busy))
      fail(run, 'Slopworks stopped before verification completed. Import again.')
    this.save()
  }
  save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
    this.version = crypto.randomUUID()
  }
  configure(id: string, profile: unknown, base: string, keep?: string[]) {
    const current = this.project(id)
    if (this.state.runs.some((r) => r.project === id && busy(r)))
      throw Error('Wait for verification to finish.')
    const project = retainLinks(current, { ...connect(current.path, profile, base), id })
    keepRegressions(project, current, keep)
    this.state.projects[this.state.projects.indexOf(current)] = project
    this.save()
    return project
  }
  add(path: string, profile?: unknown, base?: string) {
    const project = attach(this.state, connect(path, profile, base))
    this.save()
    return project
  }
  run(id: string) {
    return lookup(this.state, id)
  }
  project(id: string) {
    return connected(this.state, id)
  }
  submit(raw: unknown) {
    const input = submission.parse(raw)
    const p = this.project(input.project)
    const pins = sources(p, input).map(({ repo, source }) => localPin(repo, source))
    return this.enqueue(startReview(this.state, input, pins))
  }
  autopilot(raw: unknown) {
    const command = control.parse(raw)
    const pilot = controlAutopilot(this.state, command)
    if (command.action !== 'status' || pilot.stopped) this.save()
    return progress(this.state, pilot)
  }
  pushAutopilot(id: string, raw: unknown) {
    return this.enqueue(pushAutopilot(this.state, id, raw))
  }
  private enqueue({ run, created }: ReturnType<typeof startReview>) {
    if (!created) return run
    this.save()
    this.drain()
    return run
  }
  private drain() {
    while (this.active.size < 2) {
      const run = this.state.runs.findLast((r) => r.status === 'queued' && r.imported)
      if (!run) break
      void this.verify(run)
    }
  }
  private async verify(run: Run) {
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(this.state.timeout * 60000),
    ])
    this.active.set(run.id, controller)
    try {
      run.status = 'verifying'
      this.save()
      await verifyReview(this.project(run.project), run, join(this.dir, run.id), signal)
      signal.throwIfAborted()
      deliver(this.state, run)
    } catch (error) {
      if (!controller.signal.aborted) fail(run, error)
    } finally {
      this.active.delete(run.id)
      this.save()
      this.onReview?.(run, 'verified')
      this.drain()
    }
  }
  decide(id: string, raw: unknown) {
    const input = decision.parse(raw)
    const run = this.run(id)
    if (input.action === 'cancel') {
      if (run.status !== 'queued' && run.status !== 'verifying')
        throw Error('Verification already finished.')
      run.status = 'cancelled'
      this.active.get(id)?.abort()
    } else {
      decide(this.state, run, input)
      if (input.action === 'approve') {
        const p = this.project(run.project)
        const saved = input.saveCheck ? regression(p, run) : undefined
        if (run.repositories) approveAll(p, run, () => this.save())
        else approve(p, run)
        run.status = 'approved'
        run.decided = Date.now()
        if (saved) rememberCheck(this.state, p, saved)
      }
    }
    this.save()
    this.onReview?.(run, input.action)
  }
}
