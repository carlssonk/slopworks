import { directionKey, type Run, type Usage } from './model.ts'

// Count an objective once even when it takes several failed attempts,
// automatic updates or redirects to finish.
export function objectives(runs: Run[]) {
  const lookup = new Map(runs.map((r) => [r.id, r]))
  const groups = new Map<Run, Run[]>()
  for (const run of runs) {
    if (run.provider === 'Sample') continue
    let root = run
    const seen = new Set<string>()
    while (!seen.has(root.id)) {
      seen.add(root.id)
      const previous = lookup.get(root.parent ?? root.retryOf ?? root.replyTo ?? '')
      if (!previous || previous.project !== run.project) break
      root = previous
    }
    const group = groups.get(root) ?? []
    group.push(run)
    groups.set(root, group)
  }
  return [...groups].map(([root, attempts]) => {
    const final = attempts.find((r) => r.status === 'approved' || r.status === 'rejected')
    const reviews = attempts.filter(
      (r) =>
        r.delivered ||
        r.checks?.length ||
        r.status === 'approved' ||
        r.status === 'rejected' ||
        r.status === 'revised',
    )
    const measured = reviews.length > 0 && reviews.every((r) => r.reviewMs !== undefined)
    const reviewMs = attempts.reduce((sum, r) => sum + (r.reviewMs ?? 0), 0)
    const first = reviews.map((r) => r.delivered).filter((t): t is number => !!t)
    return {
      root,
      attempts,
      final,
      reviewMs,
      measured,
      wait: root.startedAt === undefined ? undefined : Math.max(0, root.startedAt - root.time),
      ready: first.length ? Math.max(0, Math.min(...first) - root.time) : undefined,
      builder: root.provider,
      extra:
        attempts.length > 1 ||
        attempts.some(
          (r) => r.repaired || r.visualRepair || r.challenge || r.secondOpinion || r.investigated,
        ),
    }
  })
}

export function usageTotals(usage: Usage[]) {
  const reports = usage.reduce((sum, u) => sum + (u.costReports ?? 0), 0)
  const tokenReports = usage.reduce((sum, u) => sum + (u.tokenReports ?? 0), 0)
  return {
    tracked: usage.length,
    calls: usage.length ? usage.reduce((sum, u) => sum + u.calls, 0) : undefined,
    tokens: tokenReports ? usage.reduce((sum, u) => sum + (u.tokens ?? 0), 0) : undefined,
    tokenReports,
    estimate: reports ? usage.reduce((sum, u) => sum + (u.estimateUsd ?? 0), 0) : undefined,
    reports,
  }
}

export function summary(items: ReturnType<typeof objectives>, followupDays = 0) {
  const attempts = items.flatMap((i) => i.attempts)
  const accepted = items.filter((i) => i.final?.status === 'approved')
  const followed = accepted.filter(({ final }) => {
    if (!final?.followup) return false
    return (
      !followupDays ||
      (final.decided !== undefined &&
        final.followup.time - final.decided >= followupDays * 86400000)
    )
  })
  const decided = items.filter((i) => i.final).length
  const started = items.flatMap((i) => (i.wait === undefined ? [] : [i.wait]))
  const measured = items.filter((i) => i.measured)
  const reviewed = measured.reduce((sum, i) => sum + i.reviewMs, 0)
  const timed = items.flatMap((i) => (i.ready === undefined ? [] : [i.ready]))
  const timedApprovals = accepted.filter((i) => i.measured).length
  const trackedOutcomes = followed.filter((i) => i.measured)
  const hours = reviewed / 3600000
  const rate = hours > 0 ? timedApprovals / hours : undefined
  // Unreported outcomes are unknown. Counting them as discarded penalizes
  // recent approvals, while omitting their review time would inflate the rate.
  const keptPerHour =
    hours > 0 && measured.some((i) => i.final) && timedApprovals === trackedOutcomes.length
      ? trackedOutcomes.filter((i) => i.final?.followup?.status === 'kept').length / hours
      : undefined
  const corrections = attempts.filter(
    (r) =>
      r.parent &&
      r.feedback &&
      !r.retryOf &&
      !r.replyTo &&
      !r.rerecord &&
      !r.visualRepair &&
      !r.refresh,
  )
  const usage = attempts.flatMap((r) => (r.usage ? [r.usage] : []))
  return {
    n: items.length,
    accepted: accepted.length,
    rejected: decided - accepted.length,
    decided,
    acceptance: decided ? accepted.length / decided : undefined,
    wait: started.length ? started.reduce((a, b) => a + b, 0) / started.length : undefined,
    started: started.length,
    failures: attempts.filter((r) => r.status === 'failed').length,
    stopped: attempts.filter((r) => r.status === 'cancelled').length,
    kept: followed.filter((i) => i.final?.followup?.status === 'kept').length,
    followups: followed.length,
    regressions: followed.filter((i) => i.final?.followup?.status === 'regression').length,
    reverted: followed.filter((i) => i.final?.followup?.status === 'reverted').length,
    retries: attempts.filter((r) => r.retryOf).length,
    repairs: attempts.filter((r) => r.repaired || r.visualRepair).length,
    redirects: corrections.length,
    repeated:
      corrections.length -
      new Set(corrections.map((r) => r.project + '/' + directionKey(r.feedback!))).size,
    ready: timed.length ? timed.reduce((a, b) => a + b, 0) / timed.length : undefined,
    timed: timed.length,
    measured: measured.length,
    reviewed,
    rate,
    perMinute: rate === undefined ? undefined : rate / 60,
    timedApprovals,
    timedReports: trackedOutcomes.length,
    keptPerHour,
    attempts: attempts.length,
    ...usageTotals(usage),
  }
}
