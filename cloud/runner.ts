import { visualSheet } from '../server/providers/visual.ts'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, validateChanges, validateProject } from '../server/git.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { instructions, type Builder } from '../server/builder.ts'
import { extractMoment } from '../server/providers/moment.ts'
import { produceStudio } from '../server/studio.ts'
import { produce } from '../server/pipeline.ts'
import { proofFile } from '../server/feature.ts'
import { bundle, evidence, repositoryName, type Assignment, type Role } from './protocol.ts'
import { webHost } from './web-host.ts'
import { archive, repositoryInstructions } from '../server/repository-builder.ts'
import { checkedChanges, reportSchema } from '../server/repository.ts'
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
    if (job.role !== role || job.id !== jobId || !repositoryName.test(project.path))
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
    let image: string | undefined
    if (run.resume !== 'verification' && run.visualRepair)
      image = await download(run.visualRepair.view + '-after.png')
    if ((run.studio || run.resume !== 'verification') && run.region)
      image = await download(run.region.device + '-after.png')
    if ((run.studio || run.resume !== 'verification') && run.moment)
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
    if (run.target) {
      async function handoff(
        stage: NonNullable<typeof job.stage>,
        prompt: string,
        attachment?: string,
        start?: string,
        sheet?: { image: string; code: string },
      ) {
        let response = 'edits'
        if (stage === 'criteria' && job.verificationRetry && job.requirements)
          return { [proofFile]: JSON.stringify(job.requirements) }
        if (stage !== 'build' || !job.verificationRetry) {
          if (start) {
            if (run.target?.agent !== 'Claude Code Cloud' || !p.repository)
              throw new Error('Repository access requires Claude Code Cloud.')
            await call('workspace-' + stage, 'PUT', archive(p, start))
          }
          const prepared = await call('prepare', 'POST', {
            sheet,
            input: run.studio?.assignments.findLast((a) => a.state === 'running')?.input,
            stage,
            prompt,
            requirements: stage === 'build' ? run.requirements : undefined,
            image: attachment ? readFileSync(attachment).toString('base64') : undefined,
          })
          if (run.studio) {
            const { task } = await prepared.json()
            if (!task) throw Error('Missing Studio assignment ID.')
            response = 'edits-' + task
          }
        }
        for (;;) {
          await sleep(800, undefined, { signal })
          const reply = await call(response, 'GET')
          if (reply.status !== 204) return reply.json()
        }
      }
      builder = async (...args) => {
        const stage =
          run.phase === 'repair' || (run.studio && run.repairReason) ? 'repair' : 'build'
        if (!run.repository) return handoff(stage, instructions(...args), args[4])
        const output = await handoff(stage, repositoryInstructions(p, run), args[4], args[2])
        run.builderReport = reportSchema.parse(output.report)
        return checkedChanges(p, output.edits)
      }
      if (run.studio) {
        builder.ask = async (prompt) => {
          const stage = run.studio!.assignments.findLast((a) => a.state === 'running')?.stage
          if (stage !== 'brief' && stage !== 'review' && stage !== 'plan')
            throw Error('Missing Studio task.')
          return (await handoff(stage, prompt))[proofFile]
        }
        if (run.reviewer)
          builder.review = async (packet, _signal, code) => {
            if (!packet.image || !code) throw Error('Missing Studio evidence.')
            return handoff('visual', packet.prompt, undefined, undefined, {
              image: packet.image,
              code,
            })
          }
      } else if (!job.verificationRetry || job.requirements)
        builder.ask = async (prompt) =>
          (await handoff(run.phase === 'criteria' ? 'criteria' : 'plan', prompt))[proofFile]
    }
    async function uploadCandidate(name: string) {
      const file = join(root, name)
      git(root, 'bundle', 'create', file, 'refs/slopworks/' + run.id, '^' + run.base)
      await call(name, 'PUT', readFileSync(file))
    }
    let verifying = false
    const timings = run.studio
      ? await produceStudio(
          p,
          run,
          parent,
          root,
          signal,
          builder,
          image,
          () => {},
          () => !!run.autoVisualRepair,
          {
            host: webHost(p, call, signal),
            checkpoint: async () => {
              if (!verifying) {
                await call('verifying')
                verifying = true
              }
              await uploadCandidate('checkpoint-' + run.candidate)
            },
            measure: async (task) => {
              const end = task.state !== 'running'
              const report = end && task.stage === 'verify'
              await call('measure', 'POST', {
                stage: task.stage,
                input: task.input,
                end,
                failure: task.failure,
                diff: report ? run.diff : undefined,
                feature: report ? run.feature : undefined,
                changed: report
                  ? git(root, 'diff', '--name-only', '--no-renames', '-z', run.base, task.input)
                      .split('\0')
                      .filter(Boolean)
                  : undefined,
              })
            },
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
    if (!run.studio && (run.refresh || run.rerecord)) await uploadCandidate(bundle)
    for (const name of evidence(run)) await call(name, 'PUT', readFileSync(join(root, name)))
    // Never consume the time needed to submit the verified commit for optional evidence.
    const remaining = job.deadline - Date.now() - 25000
    const sheet =
      !run.studio && run.reviewer && remaining > 5000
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
      sheet,
      candidate: run.candidate,
      diff: run.diff,
      checks: run.checks,
      feature: run.feature,
      repaired: run.repaired,
      builderReport: run.builderReport,
    })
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
