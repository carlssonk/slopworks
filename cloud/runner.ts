import { pinned } from '../server/links.ts'
import { childRun, verifyReview } from '../server/multi.ts'
import { rehearseProject } from '../server/verify.ts'
import { git, validateRelease, validateProject } from '../server/git.ts'
import { webHost } from './web-host.ts'
import { bundle, evidence, repositoryName, type Role, type Assignment } from './protocol.ts'
import type { Project } from '../src/model.ts'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
type Options = {
  url: string
  secret: string
  role: Role
  jobId: string
  token?: string
  access?: { id: string; secret: string }
  // Only supplied by the local integration harness, never by a remote request.
  remote?: string
  remoteFor?: (path: string) => string
  tokens?: Record<string, string>
  // How long to keep retrying reads while the Worker is unreachable.
  patience?: number
}
class Refused extends Error {}

export async function executeJob(options: Options) {
  const { url, secret, jobId, role, access, token, patience = 60000 } = options
  if (!/^[a-f0-9-]{36}$/.test(jobId)) throw new Error('Invalid job ID.')
  const controller = new AbortController()
  const { signal } = controller
  // Reads are safe to repeat, so a brief outage or deployment does not end the
  // job. A refusal such as a cancelled job is final. Writes are never repeated.
  async function call(step: string, method = 'POST', data?: object | Buffer): Promise<Response> {
    if (method !== 'GET') return send(step, method, data)
    const started = Date.now()
    for (let wait = 250; ; wait = Math.min(wait * 2, 5000)) {
      try {
        return await send(step, method, data)
      } catch (error) {
        if (error instanceof Refused || signal.aborted) throw error
        if (Date.now() - started + wait > patience) throw error
      }
      await sleep(wait, undefined, { signal })
    }
  }
  async function send(
    step: string,
    method: string,
    data?: object | Buffer,
    attempt = 0,
  ): Promise<Response> {
    const headers = new Headers({ Authorization: 'Bearer ' + secret })
    if (access) {
      headers.set('CF-Access-Client-Id', access.id)
      headers.set('CF-Access-Client-Secret', access.secret)
    }
    const body = Buffer.isBuffer(data) ? new Uint8Array(data) : JSON.stringify(data)
    if (data && !Buffer.isBuffer(data)) headers.set('Content-Type', 'application/json')
    const response = await fetch(url + '/jobs/' + jobId + '/' + step, {
      method,
      headers,
      body,
      redirect: 'error',
      signal:
        step === 'failed'
          ? AbortSignal.timeout(10000)
          : AbortSignal.any([signal, AbortSignal.timeout(step === 'active' ? 15000 : 60000)]),
    })
    if (
      response.status === 409 &&
      attempt < 4 &&
      (await response.json()).error === 'Review changed. Refresh and retry.'
    ) {
      await sleep(100 * (attempt + 1))
      return send(step, method, data, attempt + 1)
    }
    if (!response.ok) {
      const message = 'Runner request ' + step + ' failed (' + response.status + ').'
      if (response.status < 500 && response.status !== 429) throw new Refused(message)
      throw new Error(message)
    }
    return response
  }
  const { job, project, run, runtime }: Assignment = await (await call('claim')).json()
  const root = mkdtempSync(join(tmpdir(), 'slopworks-job-'))
  const timer = setTimeout(() => controller.abort(), Math.max(1, job.deadline - Date.now()))
  let checking = false
  let finished = false
  const poll = setInterval(() => {
    if (checking) return
    checking = true
    void call('active', 'GET')
      .then((r) => r.body?.cancel())
      .catch(() => {
        if (!finished) controller.abort()
      })
      .finally(() => (checking = false))
  }, 3000)
  // The Worker closes a job once it accepts the result. Ignore a check that is
  // still being retried at that point.
  function stopChecking() {
    finished = true
    clearInterval(poll)
  }
  async function download(step: string) {
    const file = join(root, step)
    writeFileSync(file, Buffer.from(await (await call(step, 'GET')).arrayBuffer()))
    return file
  }
  try {
    if (job.role !== role || job.id !== jobId || !repositoryName.test(project.path))
      throw new Error('Unexpected assignment.')
    function transferAt(root: string, token: string | undefined, ...args: string[]) {
      const auth = token
        ? {
            GIT_CONFIG_COUNT: '1',
            GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
            GIT_CONFIG_VALUE_0:
              'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64'),
          }
        : {}
      try {
        execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
          cwd: root,
          env: {
            PATH: process.env.PATH,
            GIT_TERMINAL_PROMPT: '0',
            GIT_CONFIG_GLOBAL: '/dev/null',
            ...auth,
          },
          stdio: 'pipe',
          timeout: 60000,
        })
      } catch {
        throw new Error(
          'Git ' + args[0] + ' failed. Check the branch, permissions and protection rules.',
        )
      }
    }
    const parts = run.repositories ? pinned(project, run) : [{ repo: project, rev: run }]
    const locations = new Map<string, string>()
    const pushes: (() => Promise<void>)[] = []
    const packed: Record<string, string> =
      role === 'publish' && run.repositories
        ? JSON.parse(readFileSync(await download(bundle), 'utf8'))
        : {}
    for (const { repo, rev } of parts) {
      if (!repositoryName.test(repo.path)) throw Error('Invalid repository name.')
      const dir = mkdtempSync(join(root, 'git-'))
      const ref = 'refs/heads/' + rev.branch
      const remote =
        options.remoteFor?.(repo.path) ??
        options.remote ??
        'https://github.com/' + repo.path + '.git'
      const auth = options.tokens ? options.tokens[repo.path] : token
      const send = (...args: string[]) => transferAt(dir, auth, ...args)
      git(dir, 'init', '--bare')
      git(dir, 'check-ref-format', ref)
      send('fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', remote, ref)
      const actual = git(dir, 'rev-parse', 'FETCH_HEAD')
      const landed = role === 'publish' && rev.candidate === actual
      if (!landed && actual !== rev.base)
        throw Error('The release branch moved. Import a new revision.')
      const local = { ...repo, path: dir }
      locations.set(repo.id, dir)
      if (!landed) validateProject(local, rev.base)
      if (!rev.candidate) continue
      if (role === 'build') {
        // Limit history to the reviewed range plus its base.
        send('fetch', '--depth=101', '--no-tags', '--no-recurse-submodules', remote, rev.candidate)
        if (git(dir, 'rev-parse', 'FETCH_HEAD') !== rev.candidate)
          throw Error('Missing source revision.')
      } else {
        if (!landed) {
          const file = join(dir, 'review.bundle')
          if (run.repositories) writeFileSync(file, Buffer.from(packed[repo.id], 'base64'))
          git(dir, 'bundle', 'unbundle', run.repositories ? file : await download(bundle))
          const part = run.repositories
            ? {
                ...childRun(run, rev as import('../src/model.ts').Revision),
                repository: repo.repository,
              }
            : run
          if (!part.imported && git(dir, 'show', '-s', '--format=%P', rev.candidate) !== rev.base)
            throw Error('Unexpected parent.')
          validateRelease(local, part)
        }
        pushes.push(async () => {
          await call('active', 'GET')
          signal.throwIfAborted()
          if (!landed)
            send(
              'push',
              '--force-with-lease=' + ref + ':' + rev.base,
              remote,
              rev.candidate + ':' + ref,
            )
          if (run.repositories) await call('applied', 'POST', { id: repo.id })
        })
      }
    }
    if (role === 'publish') {
      for (const push of pushes) await push()
      await call('published')
      return
    }
    const local = {
      ...project,
      path: locations.get(project.primaryId ?? project.id) ?? locations.get(project.id)!,
      linked: project.linked?.map((r) => ({ ...r, path: locations.get(r.id)! })),
    }
    const host = (repo: Project) =>
      runtime === 'container'
        ? webHost(
            repo,
            (step, method, data) =>
              call(
                step,
                method,
                step === 'runtime-start' && run.repositories ? { repo: repo.id } : data,
              ),
            signal,
          )
        : undefined
    if (job.test) {
      const { checks } = await rehearseProject(local, run.base, signal, { host: host(local) })
      await call('tested', 'POST', { checks })
      return
    }
    await verifyReview(local, run, root, signal, host, job.deadline)
    for (const { repo, rev } of parts) {
      if (!rev.candidate) continue
      const location = locations.get(repo.id)!
      const file = join(location, 'candidate.bundle')
      git(location, 'bundle', 'create', file, 'refs/slopworks/' + run.id, '^' + rev.base)
      if (run.repositories) packed[repo.id] = readFileSync(file).toString('base64')
      else await call(bundle, 'PUT', readFileSync(file))
    }
    if (run.repositories) await call(bundle, 'PUT', Buffer.from(JSON.stringify(packed)))
    for (const name of evidence(run)) await call(name, 'PUT', readFileSync(join(root, name)))
    stopChecking()
    await call('verified', 'POST', {
      diff: run.diff,
      commitCount: run.commitCount,
      checks: run.checks,
      verification: run.verification,
      preview: run.previewRepo,
      changes: run.repositories
        ?.filter((r) => r.candidate)
        .map(({ id, diff, checks, commitCount }) => ({ id, diff, checks, commitCount })),
    })
  } catch (error) {
    const message = signal.aborted
      ? 'Job stopped or timed out.'
      : String((error as Error).message).slice(0, 600)
    await call('failed', 'POST', { error: message }).catch(() => {})
    throw Error(message)
  } finally {
    stopChecking()
    clearTimeout(timer)
    rmSync(root, { recursive: true, force: true })
  }
}
