import { publishCapture, rememberCapture } from '../server/captures.ts'
import { nativeInstructions, type Checkout } from '../server/native.ts'
import { hasMedia } from '../src/verification.ts'
import { pinned } from '../server/links.ts'
import { produceLinked, childRun } from '../server/multi.ts'
import { visualSheet } from '../server/providers/visual.ts'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, validateChanges, validateProject } from '../server/git.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { askDiscovery, buildPacket, type Builder } from '../server/builder.ts'
import { measured, reports } from '../server/meter.ts'
import { extractMoment } from '../server/providers/moment.ts'
import { produce } from '../server/pipeline.ts'
import { proofFile } from '../server/feature.ts'
import { bundle, evidence, repositoryName, type Assignment, type Role } from './protocol.ts'
import { webHost } from './web-host.ts'
import { archive, repositoryInstructions } from '../server/repository-builder.ts'
import { workspacePartBytes, checkedChanges, reportSchema } from '../server/repository.ts'
import type { Run, Project } from '../src/model.ts'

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
  builder?: Builder
}

function diff(dir: string, run: Run) {
  return git(
    dir,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--text',
    '--no-renames',
    run.base,
    run.candidate!,
  )
}

function restore(dir: string, file: string, run: Run, project: Project) {
  const sha = run.candidate!
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid candidate.')
  git(dir, 'bundle', 'unbundle', file)
  if (git(dir, 'show', '-s', '--format=%P', sha) !== run.base || diff(dir, run) !== run.diff)
    throw new Error('The review no longer matches the imported commit.')
  validateChanges(project, run, sha)
  return sha
}

export async function executeJob(options: Options) {
  const { url, secret, jobId, role, access, token } = options
  if (!/^[a-f0-9-]{36}$/.test(jobId)) throw new Error('Invalid job ID.')
  const controller = new AbortController()
  const { signal } = controller
  async function call(
    step: string,
    method = 'POST',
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
          : AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    })
    if (
      response.status === 409 &&
      attempt < 4 &&
      (await response.json()).error === 'Review changed. Refresh and retry.'
    ) {
      await sleep(100 * (attempt + 1))
      return call(step, method, data, attempt + 1)
    }
    if (!response.ok)
      throw new Error('Runner request ' + step + ' failed (' + response.status + ').')
    return response
  }
  const { job, project, run, parent, discovery }: Assignment = await (await call('claim')).json()
  const usage = { calls: 0 }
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
    if (job.role !== role || job.id !== jobId || !repositoryName.test(project.path))
      throw new Error('Unexpected assignment.')
    const ref = 'refs/heads/' + run.branch
    const remote = options.remote ?? 'https://github.com/' + project.path + '.git'
    git(root, 'init', '--bare')
    git(root, 'check-ref-format', ref)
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
    const transfer = (...args: string[]) => transferAt(root, token, ...args)
    const paths = new Map<string, string>()
    if (run.repositories) {
      const parts = pinned(project, run)
      const before = role === 'publish' ? run : parent
      const packed: Record<string, string> = before
        ? JSON.parse(readFileSync(await download(bundle), 'utf8'))
        : {}
      const pushes: (() => Promise<void>)[] = []
      for (const { repo, rev } of parts) {
        if (!repositoryName.test(repo.path)) throw Error('Invalid repository name.')
        const location = mkdtempSync(join(root, 'git-'))
        paths.set(rev.id, location)
        const branch = 'refs/heads/' + rev.branch
        const destination =
          options.remoteFor?.(repo.path) ?? 'https://github.com/' + repo.path + '.git'
        const credential = options.tokens ? options.tokens[repo.path] : token
        const send = (...args: string[]) => transferAt(location, credential, ...args)
        git(location, 'init', '--bare')
        git(location, 'check-ref-format', branch)
        send('fetch', '--depth=1', '--no-tags', destination, branch)
        const actual = git(location, 'rev-parse', 'FETCH_HEAD')
        const landed = role === 'publish' && actual === rev.candidate
        if (!landed && actual !== rev.base)
          throw Error(rev.key + ' branch changed before publication or build.')
        if (!landed) validateProject({ ...repo, path: location }, rev.base)
        const old = before?.repositories?.find((x) => x.id === rev.id)
        if (!landed && before && old?.candidate) {
          if (run.refresh && role === 'build' && old.base !== actual)
            send('fetch', '--depth=1', '--no-tags', destination, old.base)
          const b = join(location, 'review.bundle')
          writeFileSync(b, Buffer.from(packed[rev.id], 'base64'))
          restore(location, b, childRun(before, old), { ...repo, path: location })
          git(location, 'update-ref', 'refs/slopworks/' + before.id, old.candidate)
        }
        if (role === 'publish' && rev.candidate) {
          pushes.push(async () => {
            await call('active', 'GET')
            signal.throwIfAborted()
            if (!landed)
              send(
                'push',
                '--force-with-lease=' + branch + ':' + rev.base,
                destination,
                rev.candidate + ':' + branch,
              )
            await call('applied', 'POST', { id: rev.id })
          })
        }
      }
      if (role === 'publish') {
        for (const push of pushes) await push()
        await call('published')
        return
      }
    } else {
      transfer('fetch', '--depth=1', '--no-tags', remote, ref)
      const head = git(root, 'rev-parse', 'FETCH_HEAD')
      if (role === 'publish' && head === run.candidate) {
        await call('published')
        return
      }
      if (head !== run.base)
        throw new Error('The project branch changed. Check the latest revision before continuing.')
      const p = { ...project, path: root }
      validateProject(p, run.base)
      if (role === 'publish') {
        const sha = restore(root, await download(bundle), run, p)
        // No project code or builder runs in this job. Publish one exact child
        // only while the remote still points at the reviewed parent.
        await call('active', 'GET')
        signal.throwIfAborted()
        transfer('push', '--force-with-lease=' + ref + ':' + run.base, remote, sha + ':' + ref)
        await call('published')
        return
      }
      if (run.refresh) {
        if (
          !parent ||
          !/^[a-f0-9]{40}$/.test(parent.base) ||
          parent.project !== run.project ||
          parent.branch !== run.branch
        )
          throw new Error('Invalid review update.')
        // The stored bundle is incremental and requires the original base.
        transfer('fetch', '--depth=1', '--no-tags', remote, parent.base)
        const sha = restore(root, await download(bundle), parent, p)
        git(root, 'update-ref', 'refs/slopworks/' + parent.id, sha)
        parent.refNamespace = 'refs/slopworks/'
      }
      if (run.resume === 'verification') {
        if (!run.saved) throw new Error('Missing retry candidate.')
        const file = await download('retry.bundle')
        git(root, 'bundle', 'unbundle', file)
        git(root, 'update-ref', 'refs/slopworks/' + run.saved.source, run.saved.sha)
      }
      if (parent && !run.refresh && run.resume !== 'verification')
        restore(root, await download(bundle), parent, p)
    }
    const p = { ...project, path: root }
    let image: string | undefined
    if (run.resume !== 'verification' && run.visualRepair)
      image = await download(run.visualRepair.view + '-after.png')
    if (run.resume !== 'verification' && run.region)
      image = await download(run.region.device + '-after.png')
    if (run.resume !== 'verification' && run.moment)
      image = await extractMoment(
        await download(run.moment.device + '-after.webm'),
        join(root, 'feedback.png'),
        run.moment,
        signal,
      )
    let builder: Builder =
      options.builder ??
      (async () => {
        throw new Error('Select a personal runner in Agents or configure a managed builder.')
      })
    const inspection =
      run.discovering && run.repositories
        ? pinned(project, run).map(({ repo, rev }) => ({
            key: rev.key,
            path: paths.get(rev.id)!,
            start: rev.base,
            readOnly: repo.readOnly,
          }))
        : undefined
    if (run.target) {
      async function handoff(
        stage: NonNullable<typeof job.stage>,
        prompt: string,
        attachment?: string,
        start?: string,
        editable?: string[],
        linked?: Checkout[],
      ) {
        if (stage === 'criteria' && job.verificationRetry && job.requirements)
          return { [proofFile]: JSON.stringify(job.requirements) }
        if (stage !== 'build' || !job.verificationRetry) {
          if (start) {
            if (!run.native && (run.target?.agent !== 'Claude Code Cloud' || !p.repository))
              throw new Error('Repository access requires Claude Code Cloud.')
            const step = 'workspace-' + stage
            const data = await archive(p, start, signal, run.native, linked)
            if (!run.native || data.length <= workspacePartBytes) await call(step, 'PUT', data)
            else {
              await call(step, 'POST', {})
              const parts = []
              for (let i = 0; i < data.length; i += workspacePartBytes) {
                const part = await call(
                  step + '?part=' + (parts.length + 1),
                  'PUT',
                  data.subarray(i, i + workspacePartBytes),
                )
                parts.push(await part.json())
              }
              await call(step, 'POST', { parts })
            }
          }
          await call('prepare', 'POST', {
            editable,
            stage,
            prompt,
            requirements: stage === 'build' ? run.requirements : undefined,
            image: attachment ? readFileSync(attachment).toString('base64') : undefined,
          })
        }
        for (;;) {
          await sleep(800, undefined, { signal })
          const reply = await call('edits', 'GET')
          if (reply.status !== 204) return reply.json()
        }
      }
      builder = async (...args) => {
        const stage = run.phase === 'repair' ? 'repair' : 'build'
        if (!run.repository && !run.native) {
          const packet = buildPacket(...args)
          const edits = await handoff(
            stage,
            packet.prompt,
            args[4],
            undefined,
            run.repositories || packet.editable.length < args[0].editable.length
              ? packet.editable
              : undefined,
          )
          if (Object.keys(edits).some((path) => !packet.editable.includes(path)))
            throw Error('Edit outside the files supplied for this task.')
          return edits
        }
        const output = await handoff(
          stage,
          run.native ? nativeInstructions(p, run) : repositoryInstructions(p, run),
          args[4],
          args[2],
          undefined,
          args[5]?.checkouts,
        )
        run.builderReport = reportSchema.parse(output.report)
        rememberCapture(run, output.capture)
        return checkedChanges(p, output.edits, run.native)
      }
      builder.native = run.native
      if (run.discovering)
        builder.ask = async (prompt) =>
          (
            await handoff(
              'discover',
              prompt,
              undefined,
              run.native ? run.base : undefined,
              undefined,
              inspection,
            )
          )[proofFile]
      else if (!job.verificationRetry || job.requirements)
        builder.ask = async (prompt) =>
          (await handoff(run.phase === 'criteria' ? 'criteria' : 'plan', prompt))[proofFile]
    }
    if (!run.target && options.builder) {
      const managed = measured(options.builder, { usage })
      if (
        run.repository &&
        !managed.native &&
        !run.refresh &&
        !run.rerecord &&
        run.resume !== 'verification'
      )
        throw Error('Repository access requires a native builder.')
      builder = async (...args) => {
        await call('usage', 'POST', { retry: !!args[1].repairReason, native: managed.native })
        return managed(...args)
      }
      builder.native = managed.native
      if (managed.ask)
        builder.ask = async (...args) => {
          await call('usage', 'POST', { retry: !!args[5] })
          return managed.ask!(...args)
        }
    }
    if (run.discovering) {
      if (!discovery || !builder.ask)
        throw Error('Select a hosted connection that supports discovery.')
      const raw = await askDiscovery(
        builder,
        discovery,
        signal,
        run.target ? undefined : (inspection ?? [{ path: root, start: run.base }]),
      )
      clearInterval(poll)
      await call('discovered', 'POST', { raw, stats: reports(usage) })
      return
    }
    async function uploadCandidate(name: string) {
      const file = join(root, name)
      git(root, 'bundle', 'create', file, 'refs/slopworks/' + run.id, '^' + run.base)
      await call(name, 'PUT', readFileSync(file))
    }
    const timings = run.repositories
      ? await produceLinked(
          project,
          run,
          parent,
          root,
          signal,
          builder,
          image,
          async (phase) => {
            if (!run.target && run.phase === 'criteria' && run.requirements)
              await call('requirements', 'POST', run.requirements)
            run.phase = phase === 'verifying' ? undefined : phase
            if (phase === 'verifying') await call('verifying')
          },
          {
            paths,
            host: (repo) =>
              webHost(
                repo,
                (step, method, data) =>
                  call(step, method, step === 'runtime-start' ? { repo: repo.id } : data),
                signal,
              ),
          },
        )
      : await produce(
          p,
          run,
          parent,
          root,
          signal,
          builder,
          image,
          async (phase) => {
            if (phase === 'checkpoint') {
              await uploadCandidate('checkpoint-' + run.candidate)
              return
            }
            if (!run.target && run.phase === 'criteria' && run.requirements)
              await call('requirements', 'POST', run.requirements)
            run.phase = phase === 'verifying' ? undefined : phase
            if (phase === 'verifying') await call('verifying')
          },
          webHost(p, call, signal),
        )
    if (run.repositories) {
      const changes = run.repositories.filter((r) => r.candidate)
      const packed: Record<string, string> = {}
      for (const rev of changes) {
        const location = paths.get(rev.id)!
        const file = join(location, 'candidate.bundle')
        git(location, 'bundle', 'create', file, 'refs/slopworks/' + run.id, '^' + rev.base)
        packed[rev.id] = readFileSync(file).toString('base64')
      }
      await call('manifest', 'POST', {
        preview: run.previewRepo,
        changes: changes.map(({ id, diff, candidate, checks }) => ({
          id,
          diff,
          candidate,
          checks,
        })),
      })
      await call(bundle, 'PUT', Buffer.from(JSON.stringify(packed)))
    } else if (run.refresh || run.rerecord) await uploadCandidate(bundle)
    for (const name of evidence(run)) await call(name, 'PUT', readFileSync(join(root, name)))
    if (job.deadline - Date.now() > 30000)
      run.agentCapture = await publishCapture(run, root, signal, (name, data) =>
        call(name, 'PUT', data),
      )
    // Never consume the time needed to submit the verified commit for optional evidence.
    const remaining = job.deadline - Date.now() - 25000
    const sheet =
      hasMedia(run) && run.reviewer && remaining > 5000
        ? await visualSheet(
            root,
            run,
            AbortSignal.any([signal, AbortSignal.timeout(Math.min(remaining, 15000))]),
            timings,
          ).catch(() => undefined)
        : undefined
    // The Worker releases this job before dispatching the visual reviewer.
    // Once submitted, a heartbeat could mistake success for cancellation.
    clearInterval(poll)
    await call('verified', 'POST', {
      stats: reports(usage),
      sheet,
      candidate: run.candidate,
      diff: run.diff,
      checks: run.checks,
      verification: run.verification,
      feature: run.feature,
      repaired: run.repaired,
      builderReport: run.builderReport,
      agentCapture: run.agentCapture,
    })
  } catch (error) {
    const message = signal.aborted
      ? 'Job stopped or timed out.'
      : String((error as Error).message).slice(0, 600)
    await call('failed', 'POST', { error: message, stats: reports(usage) }).catch(() => {})
    throw new Error(message)
  } finally {
    clearInterval(poll)
    clearTimeout(timer)
    rmSync(root, { recursive: true, force: true })
  }
}
