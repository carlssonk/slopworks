import { routine, type RoutineConfig } from './routine.ts'
import { jobEnvironment, type SandboxConfig } from './sandbox.ts'
import { installedRepositories, installationToken, type AppConfig } from './installation.ts'
import { discover, inspectFiles, inventory, type Scan } from '../server/profile.ts'
import type { Project } from '../src/model.ts'
import { repositoryName as valid, type Job } from './protocol.ts'

export interface Source {
  managedPlanning?: boolean | 'files'
  routineId?: string
  files?(project: Project, base: string, paths: string[]): Promise<Record<string, string>>
  routine?: ReturnType<typeof routine>
  backend?: 'Sandbox' | 'Actions'
  githubApp?: boolean
  repositories(): Promise<string[]>
  inspect(repo: string, chosen?: string): Promise<Scan>
  head(project: Project): Promise<string>
  dispatch(job: Job, repo: string, personal: boolean, secret?: string): Promise<void>
}
export type GitHubConfig = SandboxConfig &
  AppConfig &
  RoutineConfig & {
    MANAGED_PLANNING?: string
    PROJECTS?: string
    CONTROL_REPO: string
    READ_TOKEN: string
    DISPATCH_TOKEN: string
  }

export function github(env: GitHubConfig): Source {
  const app = !!env.SANDBOX || !!env.GITHUB_APP_ID
  const allowedProjects = new Set(env.PROJECTS?.split(',').map((p) => p.trim()))
  const credentials = new Map<string, Promise<string>>()
  function reader(repo: string) {
    if (!app) return env.READ_TOKEN
    if (!credentials.has(repo)) credentials.set(repo, installationToken(env, repo, false))
    return credentials.get(repo)!
  }
  async function request(repo: string, path: string, body?: object) {
    if (!valid.test(repo)) throw new Error('Expected owner/repository.')
    const token = body ? env.DISPATCH_TOKEN : await reader(repo)
    if (!token) throw new Error('Configure the GitHub credentials first.')
    const response = await fetch('https://api.github.com/repos/' + repo + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        'User-Agent': 'Slopworks',
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok)
      throw new Error(
        'GitHub returned ' + response.status + '. Check repository access and branch settings.',
      )
    return response
  }
  function eligible(repo: string) {
    return valid.test(repo) && repo.toLowerCase() !== env.CONTROL_REPO?.toLowerCase()
  }
  function allowed(repo: string) {
    if (!eligible(repo)) throw new Error('Choose a valid project repository.')
    if (!app && !allowedProjects.has(repo))
      throw new Error('Choose a repository on the Slopworks allowlist.')
  }
  async function revision(repo: string, branch: string) {
    allowed(repo)
    const result = (await (
      await request(repo, '/commits/' + encodeURIComponent(branch))
    ).json()) as { sha: string }
    if (!/^[a-f0-9]{40}$/.test(result.sha)) throw new Error('Invalid branch revision.')
    return result.sha
  }
  return {
    githubApp: app,
    routineId: env.CLAUDE_ROUTINE_ID,
    async files(project, base, paths) {
      const repo = project.path
      allowed(repo)
      if (!/^[a-f0-9]{40}$/.test(base)) throw Error('File outside the selected project scope.')
      const { tree, truncated } = (await (
        await request(repo, '/git/trees/' + base + '?recursive=1')
      ).json()) as { tree: { path: string; mode: string; size: number }[]; truncated: boolean }
      if (truncated) throw Error('Repository tree is too large to inspect safely.')
      const entries = new Map(tree.map((entry) => [entry.path, entry]))
      const permitted = new Set(
        project.repository
          ? inventory(tree.filter((entry) => /^100(644|755)$/.test(entry.mode))).files
          : project.editable,
      )
      if (
        paths.some(
          (path) =>
            !permitted.has(path) ||
            !/^100(644|755)$/.test(entries.get(path)?.mode ?? '') ||
            (entries.get(path)?.size ?? Infinity) > 200000,
        )
      )
        throw Error('File outside the selected project scope.')
      const list = await Promise.all(
        paths.map(async (path) => {
          const file = (await (
            await request(
              repo,
              '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + base,
            )
          ).json()) as { encoding: string; content: string }
          if (file.encoding !== 'base64' || file.content.length > 300000)
            throw Error('Cannot read the approved file.')
          const text = new TextDecoder('utf-8', { fatal: true }).decode(
            Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)),
          )
          if (text.includes('\0')) throw Error('Expected text source.')
          return [path, text]
        }),
      )
      return Object.fromEntries(list)
    },
    managedPlanning: env.SANDBOX
      ? !!env.CODEX_API_KEY
      : env.MANAGED_PLANNING === 'files'
        ? 'files'
        : env.MANAGED_PLANNING === '1',
    routine: routine(env),
    backend: env.SANDBOX ? 'Sandbox' : 'Actions',
    async repositories() {
      const paths = app ? await installedRepositories(env) : [...allowedProjects]
      return paths.filter(eligible).sort((a, b) => a.localeCompare(b))
    },
    async inspect(repo, chosen) {
      allowed(repo)
      const { default_branch: branch } = (await (await request(repo, '')).json()) as {
        default_branch: string
      }
      const sha = await revision(repo, branch)
      const { tree, truncated } = (await (
        await request(repo, '/git/trees/' + sha + '?recursive=1')
      ).json()) as {
        tree: { path: string; mode: string; size: number }[]
        truncated: boolean
      }
      if (truncated) throw new Error('Repository tree is too large to inspect safely.')
      const entries = tree.filter((item) => /^100(644|755)$/.test(item.mode))
      const excerpts = await Promise.all(
        inspectFiles(entries, chosen).map(async (path) => {
          const file = (await (
            await request(
              repo,
              '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + sha,
            )
          ).json()) as { content: string; encoding: string }
          if (file.encoding !== 'base64' || file.content.length > 300000)
            throw new Error('Cannot inspect ' + path)
          const text = new TextDecoder().decode(
            Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)),
          )
          return [path, text.slice(0, 32000)]
        }),
      )
      return discover(repo, sha, entries, Object.fromEntries(excerpts), { branch }, chosen)
    },
    head(project) {
      return revision(project.path, project.github!.branch)
    },
    async dispatch(job, repo, personal, secret) {
      allowed(repo)
      for (const row of job.repositories ?? []) allowed(row.path)
      if (env.SANDBOX) {
        if (!secret || !valid.test(repo)) throw new Error('Invalid sandbox assignment.')
        const grants = job.repositories ?? [{ path: repo, write: job.role === 'publish' }]
        const tokens = Object.fromEntries(
          await Promise.all(
            grants.map(async ({ path, write }) => [
              path,
              job.role === 'publish' && write
                ? await installationToken(env, path, true)
                : await reader(path),
            ]),
          ),
        )
        const values = jobEnvironment(env, job, secret, tokens[repo], personal)
        if (job.repositories) values.PROJECT_TOKENS = JSON.stringify(tokens)
        const res = await env.SANDBOX.getByName(job.id).fetch('https://internal/start', {
          method: 'POST',
          body: JSON.stringify({ env: values, deadline: job.deadline }),
        })
        if (!res.ok) throw new Error('Could not start the job sandbox.')
        return
      }
      if (app) await reader(repo)
      await request(env.CONTROL_REPO, '/actions/workflows/slopworks.yml/dispatches', {
        ref: 'main',
        inputs: { job: job.id, role: job.role },
      })
    },
  }
}
