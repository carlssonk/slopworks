import { setTimeout as sleep } from 'node:timers/promises'
import type { Project } from '../src/model.ts'
import type { WebHost } from '../server/providers/browser.ts'
import { archive } from '../server/repository-builder.ts'

type Call = (step: string, method?: string, body?: object | Buffer) => Promise<Response>
type Status = {
  phase: string
  error?: string
  route: string
  checks: string[]
  results?: { stage: string; args: string[]; code: number; output: string }[]
}

// Keep credentials on the trusted side. A new guest owns each commit, including
// repairs. Never put project-provided URLs in the job callback URL.
export function webHost(p: Project, call: Call, signal: AbortSignal): WebHost {
  return async (sha, visit, record, prepare) => {
    const files = await archive(p, sha, signal, false, undefined, prepare)
    await call('runtime-start')
    try {
      const deadline = Date.now() + 90000
      let sent = false
      let unavailableSince = 0
      for (;;) {
        signal.throwIfAborted()
        const status: Status = await (await call('runtime-status', 'GET')).json()
        if (status.error) throw new Error('App verification failed. ' + status.error)
        if (sent && status.phase === 'starting') {
          unavailableSince ||= Date.now()
          if (Date.now() - unavailableSince > 10000)
            throw new Error('The app container stopped responding.')
        } else unavailableSince = 0
        if (status.phase === 'waiting' && !sent) {
          await call('runtime-init', 'PUT', files)
          sent = true
        } else if (status.phase === 'ready' && sent) {
          for (const result of status.results ?? [])
            record?.(result.stage, result.args, result.code, result.output)
          await visit({
            entry: status.route.slice(1),
            async request(data) {
              const reply = await (await call('runtime-request', 'POST', data)).json()
              if (reply.error) throw new Error(reply.error)
              return reply
            },
          })
          return status.checks
        } else if (!sent && Date.now() > deadline)
          throw new Error('App container did not start within 90 seconds.')
        await sleep(600, undefined, { signal })
      }
    } finally {
      if (!signal.aborted) await call('runtime-stop')
    }
  }
}
