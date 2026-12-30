import { runtime } from './web-runtime.ts'
import { archive } from './repository-builder.ts'
import type { Project } from '../src/model.ts'
import type { WebHost } from './providers/browser.ts'

export function appHost(p: Project, signal: AbortSignal, host?: WebHost): WebHost {
  if (host) return host
  const runner = p.runner
  if (!runner || runner.kind === 'cli' || !runner.web)
    throw Error('This runner has no configured app host.')
  const config = { entry: p.entry, web: runner.web, setup: runner.setup, check: runner.check }
  return async (sha, visit, record, prepare) => {
    const files = await archive(p, sha, signal, false, undefined, prepare)
    const app = runtime(config, signal)
    try {
      await app.prepare(files)
      const { results, route, checks } = app.status()
      for (const row of results) record?.(row.stage, row.args, row.code, row.output)
      await visit({ entry: route.slice(1), request: app.request })
      signal.throwIfAborted()
      if (app.status().error) throw Error(app.status().error)
      return checks
    } finally {
      app.close()
    }
  }
}
