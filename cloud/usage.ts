import type { Run } from '../src/model.ts'
import type { Records } from './database.ts'
import { z } from 'zod'

// Telemetry is optional. Only the server can reserve calls or authorize work.
// The provider can report totals for at most the requests in this assignment.
const count = z.number().int().min(1).max(50).optional()
const report = z.strictObject({
  tokens: z.number().int().nonnegative().max(1e10).optional(),
  tokenReports: count,
  estimateUsd: z.number().nonnegative().max(1e6).optional(),
  costReports: count,
})
export function addReport(state: Records, run: Run, data: unknown, limit = 1) {
  if (!run.usage || !data) return
  const parsed = report.safeParse(data)
  if (!parsed.success) return
  const { tokens, tokenReports, estimateUsd, costReports } = parsed.data
  const usage = run.usage
  if (tokens !== undefined && tokenReports && tokenReports <= limit) {
    usage.tokens = (usage.tokens ?? 0) + tokens
    usage.tokenReports = (usage.tokenReports ?? 0) + tokenReports
  }
  if (estimateUsd !== undefined && costReports && costReports <= limit) {
    usage.estimateUsd = (usage.estimateUsd ?? 0) + estimateUsd
    usage.costReports = (usage.costReports ?? 0) + costReports
  }
  if (run.discovering && run.autonomy) {
    const finding = state.autonomy?.sessions
      .find((s) => s.id === run.autonomy && s.discovery === run)
      ?.findings.at(-1)
    if (finding) finding.discoveryUsage = usage
  }
}
