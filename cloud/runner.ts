import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { git, getContract, propose } from '../server/git.ts'
import { codex, type Builder } from '../server/builder.ts'
import { extractMoment } from '../server/providers/moment.ts'
import { verify } from '../server/verify.ts'
import { bundle, evidence, type Assignment, type Role } from './protocol.ts'
import type { Run } from '../src/model.ts'

type Options = {
  url: string
  secret: string
  role: Role
  jobId: string
  token?: string
  access?: { id: string; secret: string }
  // Only supplied by the local integration harness, never by a remote request.
  remote?: string
  builder?: Builder
}

function diff(dir: string, run: Run) {
  return git(
    dir,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    run.base,
    run.candidate!,
  )
}

function restore(dir: string, file: string, run: Run, editable: string[]) {
  const sha = run.candidate!
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid candidate.')
  git(dir, 'bundle', 'unbundle', file)
  if (git(dir, 'show', '-s', '--format=%P', sha) !== run.base || diff(dir, run) !== run.diff)
    throw new Error('The review no longer matches the imported commit.')
  // NUL separators preserve every byte of the path, including leading spaces.
  const entries = git(dir, 'diff', '--raw', '--no-renames', '-z', run.base, sha).split('\0')
  if (entries.length < 3 || entries.length % 2 !== 1) throw new Error('Empty or invalid candidate.')
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [before, after, , , status] = entries[i].split(' ')
    const path = entries[i + 1]
    if (
      !editable.includes(path) ||
      status !== 'M' ||
      before !== ':' + after ||
      !['100644', '100755'].includes(after)
    )
      throw new Error('Candidate changes unauthorized paths or file modes.')
  }
  return sha
}

export async function executeJob(options: Options) {
  const { url, secret, jobId, role, access, token } = options
  if (!/^[a-f0-9-]{36}$/.test(jobId)) throw new Error('Invalid job ID.')
  const controller = new AbortController()
  const { signal } = controller
  async function call(step: string, method = 'POST', data?: object | Buffer) {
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
          : AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    })
    if (!response.ok)
      throw new Error('Runner request ' + step + ' failed (' + response.status + ').')
    return response
  }
  const { job, project, run, parent }: Assignment = await (await call('claim')).json()
  const root = mkdtempSync(join(tmpdir(), 'slopworks-job-'))
  const timer = setTimeout(() => controller.abort(), Math.max(1, job.deadline - Date.now()))
  const poll = setInterval(
    () =>
      void call('active', 'GET')
        .then((r) => r.body?.cancel())
        .catch(() => controller.abort()),
    3000,
  )
  async function download(step: string) {
    const file = join(root, step)
    writeFileSync(file, Buffer.from(await (await call(step, 'GET')).arrayBuffer()))
    return file
  }
  try {
    if (
      job.role !== role ||
      job.id !== jobId ||
      !/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(project.path)
    )
      throw new Error('Unexpected assignment.')
    const ref = 'refs/heads/' + run.branch
    const remote = options.remote ?? 'https://github.com/' + project.path + '.git'
    git(root, 'init', '--bare')
    git(root, 'check-ref-format', ref)
    function transfer(...args: string[]) {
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
    transfer('fetch', '--depth=1', '--no-tags', remote, ref)
    const head = git(root, 'rev-parse', 'FETCH_HEAD')
    if (role === 'publish' && head === run.candidate) {
      await call('published')
      return
    }
    if (head !== run.base)
      throw new Error('The project branch changed. Start again from the new revision.')
    const contract = getContract(root, run.base)
    const p = { ...project, path: root }
    if (
      !isDeepStrictEqual(
        { ...contract, id: project.id, path: project.path, github: project.github },
        project,
      )
    )
      throw new Error('Project configuration changed. Reload settings in Projects.')
    if (role === 'publish') {
      const sha = restore(root, await download(bundle), run, contract.editable)
      // No project code or builder runs in this job. Publish one exact child
      // only while the remote still points at the reviewed parent.
      await call('active', 'GET')
      signal.throwIfAborted()
      transfer('push', '--force-with-lease=' + ref + ':' + run.base, remote, sha + ':' + ref)
      await call('published')
      return
    }
    const start = parent
      ? restore(root, await download(bundle), parent, contract.editable)
      : run.base
    let image: string | undefined
    if (run.region) image = await download(run.region.device + '-after.png')
    if (run.moment)
      image = await extractMoment(
        await download(run.moment.device + '-after.webm'),
        join(root, 'feedback.png'),
        run.moment,
        signal,
      )
    const edits = await (options.builder ?? codex)(p, run, start, signal, image)
    signal.throwIfAborted()
    const candidate = (run.candidate = propose(p, run, start, edits))
    const changes = diff(root, run)
    if (changes.length > 400000) throw new Error('Diff too large. Request a smaller change.')
    await call('verifying')
    const checks = await verify(p, run, root, signal)
    const file = join(root, bundle)
    git(root, 'bundle', 'create', file, 'refs/slopworks/' + run.id, '^' + run.base)
    for (const name of [bundle, ...evidence(run)])
      await call(name, 'PUT', readFileSync(join(root, name)))
    await call('verified', 'POST', { candidate, diff: changes, checks })
  } catch (error) {
    const message = signal.aborted
      ? 'Job stopped or timed out.'
      : String((error as Error).message).slice(0, 600)
    await call('failed', 'POST', { error: message }).catch(() => {})
    throw new Error(message)
  } finally {
    clearInterval(poll)
    clearTimeout(timer)
    rmSync(root, { recursive: true, force: true })
  }
}
