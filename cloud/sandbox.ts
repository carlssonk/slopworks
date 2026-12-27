import type {
  DurableObjectNamespace,
  DurableObjectState,
  Fetcher,
  ReadableStream as WorkerStream,
} from '@cloudflare/workers-types'
import type { Job } from './protocol.ts'

export type SandboxConfig = {
  SANDBOX?: DurableObjectNamespace
  SLOPWORKS_URL?: string
  ACCESS_CLIENT_ID?: string
  ACCESS_CLIENT_SECRET?: string
  CODEX_API_KEY?: string
}

export function jobEnvironment(
  env: SandboxConfig,
  job: Job,
  secret: string,
  projectToken: string,
  personal: boolean,
) {
  const { SLOPWORKS_URL, ACCESS_CLIENT_ID, ACCESS_CLIENT_SECRET } = env
  if (
    !SLOPWORKS_URL ||
    new URL(SLOPWORKS_URL).protocol !== 'https:' ||
    !ACCESS_CLIENT_ID ||
    !ACCESS_CLIENT_SECRET
  )
    throw new Error('Configure the Worker HTTPS origin and sandbox Access token.')
  const values: Record<string, string> = {
    SLOPWORKS_URL: new URL(SLOPWORKS_URL).origin,
    ACCESS_CLIENT_ID,
    ACCESS_CLIENT_SECRET,
    JOB_ID: job.id,
    JOB_ROLE: job.role,
    RUNNER_SECRET: secret,
    PROJECT_TOKEN: projectToken,
  }
  if (job.role === 'build' && !personal) {
    if (!env.CODEX_API_KEY)
      throw new Error('Select a personal runner in Agents or configure a managed Codex API key.')
    values.CODEX_API_KEY = env.CODEX_API_KEY
  }
  return values
}

// Only the Worker can reach this binding. A unique Durable Object owns one
// short-lived container, whose entrypoint exits as soon as the job finishes.
export class JobSandbox {
  constructor(private ctx: DurableObjectState) {
    // Runner callbacks go to the Worker, so this object can go idle mid-job.
    // Cloudflare resets the inactivity timeout when it recreates the object.
    if (ctx.container?.running)
      void ctx.blockConcurrencyWhile(async () => {
        const stopAt = await ctx.storage.getAlarm()
        if (stopAt && ctx.container?.running) await this.keepAlive(stopAt)
      })
  }
  private async keepAlive(stopAt: number) {
    await this.ctx.container!.setInactivityTimeout(Math.max(1, stopAt - Date.now()))
  }
  async fetch(req: Request) {
    const container = this.ctx.container
    if (!container) return new Response(null, { status: 503 })
    const path = new URL(req.url).pathname
    if (path === '/runtime/stop') {
      if (container.running) await container.destroy()
      await this.ctx.storage.deleteAlarm()
      return new Response(null, { status: 204 })
    }
    if (path === '/runtime/start') {
      if (container.running) return new Response(null, { status: 409 })
      const { deadline, config } = (await req.json()) as { deadline: number; config: object }
      await this.ctx.storage.setAlarm(deadline)
      // No project token, callback credentials, Git remote or general Internet.
      const handlers = this.ctx.exports as unknown as { PublicPackages: Fetcher }
      await container.interceptOutboundHttps('registry.npmjs.org', handlers.PublicPackages)
      container.start({
        image: container.images.job,
        instance: 'standard-2',
        enableInternet: false,
        entrypoint: ['node', '--import', 'tsx', 'cloud/runtime.ts'],
        env: {
          RUNTIME_CONFIG: JSON.stringify(config),
          NODE_EXTRA_CA_CERTS: '/etc/cloudflare/certs/cloudflare-containers-ca.crt',
        },
      })
      await this.keepAlive(deadline)
      return new Response(null, { status: 202 })
    }
    if (['/runtime/status', '/runtime/init', '/runtime/request'].includes(path)) {
      if (!container.running) return new Response(null, { status: 503 })
      try {
        const response = await container.getTcpPort(8080).fetch('http://runtime' + path, {
          method: req.method,
          body: req.body as unknown as WorkerStream | null,
          redirect: 'manual',
        })
        return response as unknown as Response
      } catch {
        return new Response(null, { status: 503 })
      }
    }
    if (path !== '/start' || container.running) return new Response(null, { status: 409 })
    const { env, deadline } = (await req.json()) as {
      env: Record<string, string>
      deadline: number
    }
    const stopAt = deadline + 30000
    await this.ctx.storage.setAlarm(stopAt)
    container.start({
      image: container.images.job,
      instance: 'standard-2',
      enableInternet: true,
      env,
    })
    try {
      await this.keepAlive(stopAt)
    } catch (error) {
      if (container.running) await container.destroy()
      throw error
    }
    return new Response(null, { status: 202 })
  }
  async alarm() {
    const container = this.ctx.container
    if (container?.running) await container.destroy()
  }
}
