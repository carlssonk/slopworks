import { jobEnvironment, type SandboxConfig } from './sandbox.ts'
import { installedRepositories, installationToken, type AppConfig } from './installation.ts'
import { discover, inspectFiles, type Scan } from '../server/profile.ts'
import type { Project } from '../src/model.ts'
import { repositoryName as valid, type Job } from './protocol.ts'

export interface Source {
  resolve(project: Project, ref: string): Promise<string>
  branches(project: Project): Promise<string[]>
  backend?: 'Sandbox' | 'Actions'
  githubApp?: boolean
  repositories(): Promise<string[]>
  inspect(repo: string, chosen?: string): Promise<Scan>
  head(project: Project): Promise<string>
  dispatch(job: Job, repo: string, secret?: string): Promise<void>
}
export type GitHubConfig = SandboxConfig &
  AppConfig & {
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
    const ref = 'heads/' + branch.split('/').map(encodeURIComponent).join('/')
    const result = (await (await request(repo, '/git/ref/' + ref)).json()) as {
      ref: string
      object: { type: string; sha: string }
    }
    if (
      result.ref !== 'refs/heads/' + branch ||
      result.object.type !== 'commit' ||
      !/^[a-f0-9]{40}$/.test(result.object.sha)
    )
      throw Error('Invalid branch revision.')
    return result.object.sha
  }
  return {
    githubApp: app,
    async resolve(project, ref) {
      if (!/^[a-f0-9]{40}$/.test(ref)) return revision(project.path, ref)
      allowed(project.path)
      const commit = (await (await request(project.path, '/commits/' + ref)).json()) as {
        sha: string
      }
      if (commit.sha !== ref) throw Error('Invalid commit revision.')
      return ref
    },
    async branches(project) {
      allowed(project.path)
      const list = (await (await request(project.path, '/branches?per_page=100')).json()) as {
        name: string
      }[]
      return list.map((row) => row.name).filter((name) => name !== project.github!.branch)
    },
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
          return [path, text.slice(0, 32000)] as const
        }),
      )
      return discover(repo, sha, entries, Object.fromEntries(excerpts), { branch }, chosen)
    },
    head(project) {
      return revision(project.path, project.github!.branch)
    },
    async dispatch(job, repo, secret) {
      allowed(repo)
      for (const row of job.repositories ?? []) allowed(row.path)
      if (env.SANDBOX) {
        if (!secret || !valid.test(repo)) throw new Error('Invalid sandbox assignment.')
        const grants = job.repositories ?? [{ path: repo, write: job.role === 'publish' }]
        const tokens = Object.fromEntries(
          await Promise.all(
            grants.map(
              async ({ path, write }) =>
                [
                  path,
                  job.role === 'publish' && write
                    ? await installationToken(env, path, true)
                    : await reader(path),
                ] as const,
            ),
          ),
        )
        const values = jobEnvironment(env, job, secret, tokens[repo])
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
