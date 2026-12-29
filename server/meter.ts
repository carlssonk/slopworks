import { AsyncLocalStorage } from 'node:async_hooks'
import type { Builder } from './builder.ts'
import type { Run, Usage } from '../src/model.ts'

// Count calls at the adapter boundary, including failed attempts. A single
// implementation can launch further requests inside a command adapter.
const current = new AsyncLocalStorage<{ usage: Usage; started: boolean }>()
export function providerRequest() {
  const item = current.getStore()
  if (!item) return
  if (item.started) item.usage.calls++
  item.started = true
}
export function providerResult(result: unknown) {
  const usage = current.getStore()?.usage
  if (!usage || !result || typeof result !== 'object') return
  const { usage: tokens, total_cost_usd: price } = result as {
    usage?: Record<string, unknown>
    total_cost_usd?: number
  }
  if (tokens && typeof tokens === 'object') {
    const counts = [
      tokens.input_tokens,
      tokens.output_tokens,
      tokens.cache_creation_input_tokens ?? 0,
      tokens.cache_read_input_tokens ?? 0,
    ]
    if (
      counts.every((t): t is number => typeof t === 'number' && Number.isSafeInteger(t) && t >= 0)
    ) {
      usage.tokens = (usage.tokens ?? 0) + counts.reduce((a, b) => a + b, 0)
      usage.tokenReports = (usage.tokenReports ?? 0) + 1
    }
  }
  // Subscription providers can report a metered equivalent. This is never
  // used as an invoice, a budget cap or authorization to switch billing.
  if (typeof price === 'number' && Number.isFinite(price) && price >= 0) {
    usage.estimateUsd = (usage.estimateUsd ?? 0) + price
    usage.costReports = (usage.costReports ?? 0) + 1
  }
}
export function trackRequest<T>(usage: Usage, work: () => Promise<T>) {
  usage.calls++
  return current.run({ usage, started: false }, work)
}
export function reports(usage: Usage) {
  if (usage.tokenReports || usage.costReports) {
    const { tokens, tokenReports, estimateUsd, costReports } = usage
    return { tokens, tokenReports, estimateUsd, costReports }
  }
}
export function measured(agent: Builder, run: Pick<Run, 'usage'>): Builder {
  function count<T>(work: () => Promise<T>) {
    return trackRequest((run.usage ??= { calls: 0 }), work)
  }
  const proxy: Builder = (...args) => count(() => agent(...args))
  proxy.native = agent.native
  if (agent.ask) proxy.ask = (...args) => count(() => agent.ask!(...args))
  if (agent.review) proxy.review = (...args) => count(() => agent.review!(...args))
  return proxy
}
