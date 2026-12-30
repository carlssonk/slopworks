import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { activityQuery, fence, holdQuery, releaseQuery, type Activity } from './hold.ts'

const minute = 60000
export type Steps = {
  id: string
  // Runs the statements in order and returns the rows of the last one.
  query(statements: string[]): Promise<Record<string, unknown>[]>
  deploy(): Promise<void>
  log(message: string): void
  signal?: AbortSignal
  sleep?(ms: number): Promise<void>
  waitMinutes?: number
  confirmMinutes?: number
}

// Pause new jobs, wait for running ones, deploy, then let the new Worker end
// the pause. Any failure ends it here. A crash leaves it to expire by itself.
export async function release(steps: Steps) {
  const { id, query, deploy, log, signal, waitMinutes = 60, confirmMinutes = 8 } = steps
  const sleep = steps.sleep ?? ((ms: number) => delay(ms, undefined, { signal }).then(() => {}))
  async function hold(minutes: number, options: { fenced?: boolean; ready?: boolean } = {}) {
    const [row] = await query([
      holdQuery({ id, until: Date.now() + minutes * minute, ready: options.ready }),
      ...(options.fenced ? [fence] : []),
      activityQuery(),
    ])
    const activity = row as Activity | undefined
    if (activity?.holder !== id) throw new Error('Another deployment is already in progress.')
    return activity
  }
  const active = (a: Activity) => a.jobs + a.reviews + a.tests
  let paused = false
  try {
    const limit = Date.now() + waitMinutes * minute
    let current = await hold(5, { fenced: true })
    paused = true
    log('New tasks are paused.')
    let reported = -1
    for (;;) {
      signal?.throwIfAborted()
      if (!active(current)) {
        // Cover the whole deployment, then check again. This also catches a job
        // that started if an earlier, shorter pause expired unexpectedly.
        current = await hold(45, { fenced: true })
        if (!active(current)) break
      }
      if (active(current) !== reported) {
        reported = active(current)
        log('Waiting for ' + reported + ' running ' + (reported === 1 ? 'job.' : 'jobs.'))
      }
      if (Date.now() >= limit)
        throw new Error('Tasks are still running after ' + waitMinutes + ' minutes. Not deployed.')
      await sleep(20000)
      current = await hold(5)
    }
    log('No tasks are running. Deploying.')
    await deploy()
    await hold(confirmMinutes + 2, { ready: true })
    log('Deployed. Waiting for the new version to respond.')
    const confirmBy = Date.now() + confirmMinutes * minute
    for (;;) {
      const [row] = await query([activityQuery()])
      if ((row as Activity).holder !== id) break
      if (Date.now() >= confirmBy)
        throw new Error(
          'The new version did not confirm that it is running. Check the site. ' +
            'To go back, run wrangler rollback with the same configuration.',
        )
      await sleep(10000)
    }
    paused = false
    log('The new version is running. New tasks have resumed.')
  } finally {
    if (paused)
      await query([releaseQuery(id), fence]).then(
        () => log('New tasks have resumed.'),
        () => log('Could not end the pause. It expires by itself within an hour.'),
      )
  }
}

// Workflow logs of a public repository are public. Hide private settings even
// if the provider echoes them in an error.
export function redact(text: string, secrets: (string | undefined)[]) {
  const values = secrets.filter((s): s is string => !!s && s.length > 3)
  for (const value of values.sort((a, b) => b.length - a.length))
    text = text.replaceAll(value, '***')
  return text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '***')
}

// A signed-out visitor must be sent to the login or refused, never served.
export async function checkSignedOut(origin: string, get: typeof fetch = fetch) {
  const response = await get(new URL('/api/state', origin), {
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
  })
  await response.body?.cancel()
  if (response.ok)
    throw new Error('The site answered a signed-out request. Check Cloudflare Access.')
  if (response.status >= 500)
    throw new Error('The site returned an error (' + response.status + ').')
}

async function main() {
  const config = process.argv[2] ?? 'wrangler.personal.jsonc'
  if (!existsSync(config)) throw new Error('Missing ' + config + '.')
  const waitMinutes = Number(process.env.DEPLOY_WAIT_MINUTES || 60)
  if (!Number.isInteger(waitMinutes) || waitMinutes < 0 || waitMinutes > 270)
    throw new Error('Choose a wait of 0 to 270 minutes.')
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  if (git('status', '--porcelain')) throw new Error('Commit or set aside local changes first.')
  const { unstable_readConfig } = await import('wrangler')
  const settings = unstable_readConfig({ config })
  const routes = [...(settings.routes ?? []), settings.route].filter((r) => !!r)
  const vars = Object.values(settings.vars ?? {}).map(String)
  const secrets = [
    ...vars,
    ...vars.filter((v) => URL.canParse(v)).map((v) => new URL(v).host),
    ...routes.map((r) => (typeof r === 'string' ? r : r!.pattern)),
    ...settings.d1_databases.map((d) => d.database_id),
    settings.account_id,
    process.env.CLOUDFLARE_ACCOUNT_ID,
    process.env.CLOUDFLARE_API_TOKEN,
  ]
  const database = settings.d1_databases.find((d) => d.binding === 'DB')
  if (!database) throw new Error('The configuration has no DB binding.')
  function run(label: string, args: string[]) {
    return new Promise<string>((resolve, reject) =>
      execFile(
        'pnpm',
        ['exec', 'wrangler', ...args, '-c', config],
        { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout)
          const output = redact(stdout + '\n' + stderr, secrets).trim()
          reject(new Error(label + ' failed.\n' + output.split('\n').slice(-30).join('\n')))
        },
      ),
    )
  }
  const controller = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM'] as const)
    process.once(name, () => controller.abort(new Error('Deployment stopped.')))

  // Finish everything slow or likely to fail before pausing tasks. The dry run
  // also builds the container image, so the deployment can reuse its layers.
  console.log('Building.')
  execFileSync('pnpm', ['build'], { stdio: 'inherit' })
  const pending = await run('Migration check', ['d1', 'migrations', 'list', 'DB', '--remote'])
  if (!pending.includes('No migrations to apply'))
    throw new Error('Apply the pending D1 migrations first. See cloud/personal.md.')
  const out = mkdtempSync(join(tmpdir(), 'slopworks-deploy-'))
  try {
    await run('Build check', ['deploy', '--dry-run', '--outdir', out])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
  controller.signal.throwIfAborted()

  const id = randomUUID()
  await release({
    id,
    waitMinutes,
    signal: controller.signal,
    log: (message) => console.log(message),
    async query(statements) {
      const command = statements.join(';')
      const output = await run('Database request', [
        ...['d1', 'execute', 'DB', '--remote', '--json', '--yes', '--command', command],
      ])
      return JSON.parse(output).at(-1).results
    },
    async deploy() {
      const message = git('log', '-1', '--format=%h %s').slice(0, 100)
      await run('Deployment', ['deploy', '--var', 'DEPLOY_ID:' + id, '--message', message])
    },
  })
  const origin = settings.vars?.SLOPWORKS_URL
  if (typeof origin === 'string') {
    await checkSignedOut(origin)
    console.log('Signed-out requests are refused.')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error((error as Error).message)
    process.exitCode = 1
  })
