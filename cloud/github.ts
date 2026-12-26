import { parse } from 'yaml'
import { contract } from '../server/contract.ts'
import type { Project } from '../src/model.ts'
import type { Job } from './protocol.ts'

export interface Source {
  project(repo: string, id: string): Promise<Project>
  head(project: Project): Promise<string>
  dispatch(job: Job): Promise<void>
}
export type GitHubConfig = {
  PROJECTS: string
  CONTROL_REPO: string
  READ_TOKEN: string
  DISPATCH_TOKEN: string
}

export function github(env: GitHubConfig): Source {
  const valid = /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/
  async function request(repo: string, path: string, body?: object) {
    if (!valid.test(repo)) throw new Error('Expected owner/repository.')
    const token = body ? env.DISPATCH_TOKEN : env.READ_TOKEN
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
  function allowed(repo: string) {
    const projects = env.PROJECTS?.split(',').map((p) => p.trim())
    if (!projects?.includes(repo) || repo.toLowerCase() === env.CONTROL_REPO?.toLowerCase())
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
    async project(repo, id) {
      allowed(repo)
      const { default_branch: branch } = (await (await request(repo, '')).json()) as {
        default_branch: string
      }
      const sha = await revision(repo, branch)
      const configPath = '.slopworks/project.yaml'
      const file = (await (
        await request(repo, '/contents/' + configPath + '?ref=' + sha)
      ).json()) as { content: string; encoding: string }
      if (file.encoding !== 'base64' || file.content.length > 64000)
        throw new Error('Invalid project configuration.')
      const content = new TextDecoder().decode(
        Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)),
      )
      return { id, path: repo, github: { branch }, configPath, ...contract.parse(parse(content)) }
    },
    head(project) {
      return revision(project.path, project.github!.branch)
    },
    async dispatch(job) {
      await request(env.CONTROL_REPO, '/actions/workflows/slopworks.yml/dispatches', {
        ref: 'main',
        inputs: { job: job.id, role: job.role },
      })
    },
  }
}
