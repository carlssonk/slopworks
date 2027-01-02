import { z } from 'zod'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Project } from '../src/model.ts'
import type { WebHost } from '../server/providers/browser.ts'
import { archive } from '../server/archive.ts'

type Call = (step: string, method?: string, body?: object | Buffer) => Promise<Response>
const result = z.object({
  stage: z.string(),
  args: z.array(z.string()),
  code: z.number(),
  output: z.string(),
})
const ready = z.object({
  route: z.string(),
  checks: z.array(z.string()),
  results: z.array(result).default([]),
})
const reply = z.object({
  status: z.number(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
})
const status = z.object({ phase: z.string().optional(), error: z.string().optional() })

// Keep credentials on the trusted side. A new guest owns each commit, including
// repairs. Never put project-provided URLs in the job callback URL.
export function webHost(p: Project, call: Call, signal: AbortSignal): WebHost {
  return async (sha, visit, record) => {
    const files = await archive(p, sha, signal)
    await call('runtime-start')
    try {
      const deadline = Date.now() + 90000
      let sent = false
      let unavailableSince = 0
      for (;;) {
        signal.throwIfAborted()
        const data: unknown = await (await call('runtime-status', 'GET')).json()
        const { phase, error } = status.parse(data)
        if (error) throw new Error('App verification failed. ' + error)
        if (sent && phase === 'starting') {
          unavailableSince ||= Date.now()
          if (Date.now() - unavailableSince > 10000)
            throw new Error('The app container stopped responding.')
        } else unavailableSince = 0
        if (phase === 'waiting' && !sent) {
          await call('runtime-init', 'PUT', files)
          sent = true
        } else if (phase === 'ready' && sent) {
          const { results, route, checks } = ready.parse(data)
          for (const result of results)
            record?.(result.stage, result.args, result.code, result.output)
          await visit({
            entry: route.slice(1),
            async request(data) {
              const response: unknown = await (await call('runtime-request', 'POST', data)).json()
              const { error } = status.parse(response)
              if (error) throw new Error(error)
              return reply.parse(response)
            },
          })
          return checks
        } else if (!sent && Date.now() > deadline)
          throw new Error('App container did not start within 90 seconds.')
        await sleep(600, undefined, { signal })
      }
    } finally {
      if (!signal.aborted) await call('runtime-stop')
    }
  }
}
