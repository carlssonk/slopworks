import type { Run } from '../src/model.ts'
import type { D1Database } from '@cloudflare/workers-types'
import type { Job } from './protocol.ts'
import { digest, randomToken } from './personal.ts'

// Always rotate the identity and sandbox credential. Only carry explicitly
// selected build inputs across a retry, never a previous claim or upload.
export async function createJob(
  fields: Pick<
    Job,
    'run' | 'role' | 'repositories' | 'deadline' | 'machine' | 'timeout' | 'pollable'
  >,
  projectPath: string,
  sandbox: boolean,
) {
  const secret = sandbox ? randomToken() : undefined
  const job: Job = {
    ...fields,
    id: crypto.randomUUID(),
    claimed: false,
    digest: secret ? await digest(secret) : undefined,
  }
  return { job, repo: job.repositories?.[0]?.path ?? projectPath, secret }
}

export async function recoverJob(old: Job, projectPath: string) {
  const { run, role, repositories, machine, timeout, pollable } = old
  const next = await createJob(
    {
      run,
      role,
      repositories,
      machine,
      timeout,
      pollable,
      deadline: Date.now() + 5 * 60000,
    },
    projectPath,
    true,
  )
  const { response, suppliedFiles, investigation, stage, requirements } = old
  const job: Job = {
    ...next.job,
    handoff: 'ready',
    verificationRetry: true,
    response,
    suppliedFiles,
    investigation,
    stage,
    requirements,
  }
  return { ...next, job }
}

export async function authorizedJob(job: Job, user: string, authorization?: string) {
  return job.digest
    ? user === 'sandbox' && !!authorization && (await digest(authorization.slice(7))) === job.digest
    : job.role === user
}

// Only answer liveness and empty handoff polls here. Expiry, discovery,
// session authorization and actual delivery use the full transaction.
export async function pollJob(
  db: D1Database,
  id: string,
  step: string,
  user: string,
  authorization?: string,
) {
  const rows = await db
    .prepare("SELECT key,value FROM records WHERE key IN ('job','moreJobs')")
    .all<{ key: string; value: string }>()
  const jobs: (Job | null)[] = rows.results.flatMap(({ key, value }) =>
    key === 'job' ? [JSON.parse(value)] : JSON.parse(value),
  )
  const job = jobs.find((j) => j?.id === id)
  if (!job?.pollable || !job.claimed || job.deadline <= Date.now()) return
  if (!(await authorizedJob(job, user, authorization))) return 409
  if (step === 'active') return 200
  if (
    step === 'edits' &&
    job.role === 'build' &&
    job.handoff &&
    job.handoff !== 'ready' &&
    !job.response
  )
    return 204
}

export const rejected = () => new Error('This action is no longer available.')
export function workspaceKey(job: Job, run: Run, stage = job.stage) {
  if (
    job.role === 'build' &&
    (run.repository || run.native) &&
    run.target &&
    (stage === 'build' || stage === 'repair' || (run.discovering && stage === 'discover'))
  )
    return 'handoffs/' + job.id + '/workspace-' + stage + '.tar.gz'
}
