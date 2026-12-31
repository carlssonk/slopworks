#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { submissionProject, reviewSummary } from './reviews.ts'
import type { Progress } from '../src/autopilot.ts'
import { autopilotHelp, instructions, printProgress, sessionId, stopTime } from './autopilot-cli.ts'

type Project = ReturnType<typeof submissionProject>
type Repository = Project['repositories'][number]
type Review = ReturnType<typeof reviewSummary>

const help = `Send a commit to a running local Slopworks server for review.

  slopworks context --json
  slopworks push
  slopworks push --title "Menu spacing" --wait --json
  slopworks feedback REVIEW_ID_OR_URL
  slopworks push --revision REVIEW_ID_OR_URL --wait
  slopworks push --project /path/to/checkout --head feature/menu
  slopworks autopilot --help

By default, push submits the current clean HEAD from a connected checkout
or worktree. It never stages edits, runs git push or approves a release.
context checks this Git repository's connection and release base without
changing anything. Only an unambiguous writable match enables handoff.

--head        Local branch or full commit ID (defaults to HEAD)
--project     Connected release checkout path, project name or project ID
--base        Guard against a different release branch or base commit
--revision    Replace an open review when verification finishes
--autopilot   Send the current task to a running Autopilot session
--title       Optional description (defaults to the commit subject)
--expect      Text expected on the proposed version
--wait        Wait for verification and report warnings
--json        Return a single JSON result for tools
--port        Local Slopworks port (default 4317 or SLOPWORKS_PORT)

For multiple repositories repeat --head folder=ref for each changed one.
The earlier slopworks review --head REF syntax also works.`

function git(path: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', path, ...args],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  ).trim()
}
function common(path: string) {
  try {
    return realpathSync(git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
  } catch {
    return undefined
  }
}
function context(projects: Project[]) {
  const cwd = process.cwd()
  const here = common(cwd)
  const matches = projects.flatMap((p) =>
    p.repositories.filter((r) => here && common(r.path) === here).map((r) => ({ p, r })),
  )
  if (!matches.length) return { connected: false, handoff: false }
  if (matches.length > 1) return { connected: true, handoff: false, reason: 'ambiguous' }
  const { p, r } = matches[0]
  if (!r.releaseBranch)
    throw Error('Confirm the release branch in project settings and restart an outdated server.')
  const base = git(
    cwd,
    'rev-parse',
    '--verify',
    '--end-of-options',
    'refs/heads/' + r.releaseBranch + '^{commit}',
  )
  return {
    connected: true,
    handoff: !r.readOnly,
    project: p.id,
    repository: r.key,
    releaseBranch: r.releaseBranch,
    base,
    releaseCheckout:
      realpathSync(git(cwd, 'rev-parse', '--show-toplevel')) === realpathSync(r.path),
    linked: p.repositories.length > 1,
  }
}
function select(projects: Project[], key: string | undefined, parent?: Review) {
  const here = common(process.cwd())
  const matches = (repo: Repository) => !!here && common(repo.path) === here
  let path: string | undefined
  if (key) {
    try {
      path = realpathSync(key)
    } catch {
      /* project name or ID */
    }
  }
  const choices = projects.filter((p) => {
    if (parent && p.id !== parent.project) return false
    if (key) return p.id === key || p.name === key || p.repositories.some((r) => r.path === path)
    return !!parent || p.repositories.some(matches)
  })
  if (!choices.length && !key && !parent) {
    if (!here) throw Error('Run slopworks push inside a connected Git checkout or worktree.')
    throw Error(
      'No connected project matches this checkout. Connect its release checkout once in Slopworks → Projects.',
    )
  }
  if (choices.length !== 1)
    throw Error('Choose a connected release checkout with --project /path/to/repo.')
  return { project: choices[0], matches }
}

function reviewRef(input: string) {
  const ref =
    /^(?:http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/#)?([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.exec(
      input,
    )
  if (!ref) throw Error('Use a review ID or a local Slopworks review link.')
  return { port: ref[1], id: ref[2].toLowerCase() }
}

let json = process.argv.includes('--json')
async function main() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' },
      head: { type: 'string', multiple: true },
      base: { type: 'string' },
      title: { type: 'string' },
      expect: { type: 'string' },
      revision: { type: 'string' },
      autopilot: { type: 'string' },
      limit: { type: 'string' },
      minutes: { type: 'string' },
      until: { type: 'string' },
      continuous: { type: 'boolean' },
      port: { type: 'string' },
      wait: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  json = !!v.json
  const [action = 'review', id, argument, ...rest] = positionals
  const pilot = action === 'autopilot'
  if (v.help || (pilot && !id)) {
    console.log(pilot ? autopilotHelp : help)
    return
  }
  if (action === 'context') {
    if (positionals.length !== 1 || Object.keys(v).some((k) => k !== 'json' && k !== 'port'))
      throw Error('Usage: slopworks context [--json] [--port PORT]')
  } else if (
    !(pilot && id === 'start') &&
    (v.limit !== undefined || v.minutes !== undefined || v.until !== undefined || v.continuous)
  )
    throw Error('Set limits with slopworks autopilot start.')
  if (v.autopilot !== undefined && action !== 'push') throw Error(autopilotHelp)
  if (
    (pilot || v.autopilot !== undefined) &&
    [v.head, v.base, v.revision, v.title, v.expect].some((x) => x !== undefined)
  )
    throw Error('Autopilot uses the selected task and the current clean commit.')
  if (
    !pilot &&
    action !== 'context' &&
    (action === 'feedback'
      ? positionals.length !== 2
      : positionals.length > 1 || (action !== 'push' && !(action === 'review' && v.head?.length)))
  )
    throw Error(help)

  const ref =
    pilot && id === 'next'
      ? reviewRef(argument ?? '')
      : action === 'feedback'
        ? reviewRef(id)
        : v.revision !== undefined
          ? reviewRef(v.revision)
          : undefined
  const port = Number(
    v.port ??
      ref?.port ??
      process.env.SLOPWORKS_PORT ??
      (action === 'review' ? process.env.PORT : undefined) ??
      4317,
  )
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid local port.')
  if (ref?.port && Number(ref.port) !== port) throw Error('The review link and --port must match.')
  const origin = 'http://127.0.0.1:' + port
  async function api<T>(path: string, body?: object): Promise<T> {
    const res = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(action === 'context' ? 2500 : 30000),
    }).catch(() => {
      throw Error('Cannot reach Slopworks at ' + origin + '. Start it with pnpm dev.')
    })
    if (!res.headers.get('content-type')?.includes('application/json'))
      throw Error(
        'Expected the Slopworks API at ' + origin + '. Check the port and restart Slopworks.',
      )
    const result = await res.json()
    if (!res.ok) throw Error(result.error ?? 'Slopworks request failed.')
    return result
  }

  if (process.env.SLOPWORKS_MANAGED === '1') {
    if (action !== 'context') throw Error('Slopworks handles submission for this task.')
    console.log(JSON.stringify({ handoff: false, reason: 'managed' }))
    return
  }
  if (action === 'context') {
    console.log(JSON.stringify(context(await api<Project[]>('projects')), null, json ? 0 : 2))
    return
  }
  async function read(id: string) {
    const run = await api<Review>('reviews/' + id)
    const note = run.feedback
    const device = note?.region?.device ?? note?.moment?.device
    return {
      ...run,
      url: origin + '/#' + id,
      media: device
        ? origin + '/api/media/' + id + '/' + device + '-after.' + (note?.moment ? 'webm' : 'png')
        : undefined,
    }
  }
  if (action === 'feedback') {
    console.log(JSON.stringify(await read(ref!.id), null, 2))
    return
  }
  const status = (key: string) =>
    api<Progress>('autopilot', { action: 'status', id: sessionId(key) })
  const report = (state: Progress) => {
    const data = instructions(state, origin)
    if (json) console.log(JSON.stringify(data))
    else printProgress(data)
  }
  if (pilot && id !== 'start') {
    if (id === 'status' && !rest.length) return report(await status(argument))
    if (id === 'stop' && rest.length <= 1)
      return report(
        await api('autopilot', { action: 'stop', id: sessionId(argument), reason: rest[0] }),
      )
    if (id === 'next' && rest.length && rest.length <= 3)
      return report(await api('autopilot', { action: 'next', review: ref!.id, suggestions: rest }))
    throw Error(autopilotHelp)
  }
  if (pilot && (rest.length || !argument)) throw Error(autopilotHelp)
  const session = v.autopilot !== undefined ? await status(v.autopilot) : undefined
  const parent = ref ? await read(ref.id) : undefined
  const { project: p, matches } = select(
    await api<Project[]>('projects'),
    v.project ?? session?.project,
    parent,
  )
  const linked = p.repositories.length > 1
  function resolve(value: string, repo: Repository) {
    if (value !== 'HEAD') return value
    if (!matches(repo))
      throw Error(
        'Run from a worktree of the selected repository or pass --head with a branch or full commit ID.',
      )
    const cwd = process.cwd()
    if (action === 'push' && git(cwd, 'status', '--porcelain', '--untracked-files=normal'))
      throw Error(
        session
          ? 'Uncommitted files found. Commit just this task in your clean Autopilot worktree.'
          : 'Uncommitted files found. Commit the intended changes, or use --head with an explicit branch or full commit ID to submit only committed work.',
      )
    return git(cwd, 'rev-parse', '--verify', 'HEAD')
  }
  if (pilot || session) {
    const repos = p.repositories.filter(matches)
    if (repos.length !== 1 || repos[0].readOnly)
      throw Error('Run from a writable connected worktree.')
    const source = { project: p.id, repository: repos[0].id }
    if (pilot)
      return report(
        await api('autopilot', {
          action: 'start',
          ...source,
          goal: argument,
          limit: v.limit !== undefined ? Number(v.limit) : undefined,
          until: stopTime(v.minutes, v.until),
          continuous: v.continuous,
        }),
      )
    const result = await api<{ id: string }>('autopilot/' + session!.id + '/reviews', {
      ...source,
      head: resolve('HEAD', repos[0]),
    })
    return output(result.id, session!.id)
  }
  const heads: Record<string, string> = Object.create(null)
  if (linked && !v.head) {
    const repos = p.repositories.filter(matches)
    if (repos.length !== 1) throw Error('Choose the linked repository with --head folder=ref.')
    // A follow-up from one worktree keeps the other reviewed commits pinned.
    for (const repo of parent?.repositories ?? [])
      if (repo.candidate) heads[repo.id] = repo.candidate
    heads[repos[0].id] = resolve('HEAD', repos[0])
  } else if (linked) {
    for (const entry of v.head!) {
      const i = entry.indexOf('=')
      const repo = p.repositories.find((r) => r.key === entry.slice(0, i))
      if (i < 1 || !repo || heads[repo.id])
        throw Error('Use one --head folder=ref per changed repository.')
      heads[repo.id] = resolve(entry.slice(i + 1), repo)
    }
  } else if ((v.head?.length ?? 0) > 1) throw Error('Use one --head for this project.')
  const result = await api<{ id: string }>('reviews', {
    project: p.id,
    base: v.base,
    goal: v.title,
    criteria: v.expect,
    parent: parent?.id,
    ...(linked ? { heads } : { head: resolve(v.head?.[0] ?? 'HEAD', p.repositories[0]) }),
  })
  return output(result.id)

  async function output(id: string, pilotId?: string) {
    if (!json) console.log(origin + '/#' + id)
    if (!json && !v.wait && !pilotId) return
    let run = await read(id)
    while ((v.wait || pilotId) && ['queued', 'verifying'].includes(run.status)) {
      await sleep(900)
      run = await read(id)
    }
    const autopilot = pilotId ? instructions(await status(pilotId), origin) : undefined
    if (json) console.log(JSON.stringify({ ...run, autopilot }))
    else {
      console.log(run.status, run.candidate)
      for (const warning of run.warnings) console.warn(warning)
      if (run.error) console.error(run.error)
      if (autopilot) printProgress(autopilot)
    }
    if (run.status === 'failed' || run.status === 'cancelled') process.exitCode = 1
  }
}
main().catch((error) => {
  if (json) console.log(JSON.stringify({ error: error.message }))
  else console.error(error.message)
  process.exitCode = 1
})
