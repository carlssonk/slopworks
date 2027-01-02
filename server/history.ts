import { busy, type State, type Run } from '../src/model.ts'

// Interpret records from previous releases only at the storage boundary.
// A review keeps the ID used by its Git ref, bundle and recordings.
type LegacyRun = Run & {
  reviewer?: unknown
  visual?: { status: string }
  autonomy?: string
  phase?: string
  repairReason?: string
  saved?: unknown
  sessions?: { status: string }[]
  refreshPending?: { approval: string }
  retryOf?: string
  afterApproval?: string
  dependsOn?: string[]
  handledSuggestions?: string[]

  explore?: { options: LegacyRun[]; chosen?: string }
  direction?: string
  fromOption?: string
  comparison?: string
  recheck?: string[]
  exploreAgent?: unknown
  previousFailures?: unknown
  studio?: {
    reviewedSha?: string
    review?: { verdict: string; findings?: { file: string; note: string }[] }
    split?: { integrated?: string; plan?: { parts: { state: string; sha?: string }[] } }
  }
}

const interrupted = 'This job used a retired workflow. Import the finished change for review.'
function validReview(run: LegacyRun) {
  if (!run.candidate || !run.checks?.length) return false
  if (!run.studio) return true
  const { review, reviewedSha, split } = run.studio
  return (
    reviewedSha === run.candidate &&
    !!review &&
    ['pass', 'changes'].includes(review.verdict) &&
    (!run.reviewer || run.visual?.status === 'complete') &&
    (!split ||
      (split.integrated === run.candidate &&
        review.verdict === 'pass' &&
        split.plan?.parts.length === 2 &&
        split.plan.parts.every((p) => p.state === 'ready' && p.sha)))
  )
}
export function restoreHistory(state: State, option?: (id: string) => LegacyRun | undefined) {
  const legacy = state as State & {
    team?: unknown
    reviewLimit?: number
    autonomy?: {
      plans: { id: string; enabled?: boolean; pauseReason?: string }[]
      sessions: {
        plan: string
        ended?: number
        reason?: string
        building?: string
        discovery?: { id: string }
        findings: { ideas: { run?: string }[] }[]
      }[]
    }
    memory?: Record<string, { dismissed: string[]; rules: { sources: string[] }[] }>
    preferences?: Record<string, { rules: { source?: string }[] }>
  }
  const removed = new Set<string>()
  const archived: string[] = []
  const replacements = new Map<string, string>()
  const paused = new Set<string>()
  let changed = false
  for (const key of [
    'team',
    'reviewLimit',
    'agent',
    'localAgent',
    'localReviewer',
    'reviewer',
    'autoVisualRepair',
    'parallel',
    'target',
  ]) {
    if (key in legacy) {
      Reflect.deleteProperty(legacy, key)
      changed = true
    }
  }

  // Old projects released to the active checkout. Remember an unambiguous
  // historical target so changing worktrees cannot silently retarget them.
  for (const project of state.projects) {
    for (const repo of [project, ...(project.linked ?? [])]) {
      if (repo.github || repo.releaseBranch) continue
      const id = repo === project ? (project.primaryId ?? project.id) : repo.id
      const names = new Set<string>()
      for (const run of state.runs) {
        if (run.project !== project.id) continue
        const branch =
          run.repositories?.find((revision) => revision.id === id)?.branch ??
          (!run.repositories && repo === project ? run.branch : undefined)
        if (branch) names.add(branch)
      }
      if (names.size === 1) {
        repo.releaseBranch = Array.from(names)[0]
        changed = true
      }
    }
  }

  function stop(run: LegacyRun) {
    removed.add(run.id)
    run.status = 'failed'
    run.error = interrupted
    delete run.phase
    delete run.repairReason
    delete run.saved
    delete run.refreshPending
    for (const entry of run.sessions ?? [])
      if (entry.status === 'generating' || entry.status === 'waiting') entry.status = 'stopped'
  }

  for (const plan of legacy.autonomy?.plans ?? []) {
    paused.add(plan.id)
    if (plan.enabled !== false) {
      plan.enabled = false
      plan.pauseReason = 'Agent schedules have been retired.'
      changed = true
    }
  }

  state.runs = state.runs.flatMap((run: LegacyRun): Run[] => {
    if (busy(run) && !run.imported && run.status !== 'publishing') {
      changed = true
      stop(run)
    }
    delete run.recheck
    if (run.studio) {
      changed = true
      removed.add(run.id)
      if (run.candidate) run.evidenceRevision = run.candidate
      const findings = run.studio.review?.findings
      if (findings?.length && run.studio.review?.verdict === 'changes')
        run.historyNote = findings.map((f) => f.file + ' · ' + f.note).join('\n')
      if (busy(run) || (run.status === 'review' && !validReview(run))) stop(run)
      delete run.studio
    }
    const group = run.explore
    if (!group) return [run]
    changed = true
    removed.add(run.id)
    const options = group.options
      .map((o) => option?.(o.id) ?? o)
      .filter((o) => o.project === run.project && o.base === run.base && o.branch === run.branch)
    if (!options.length) {
      delete run.explore
      stop(run)
      return [run]
    }
    archived.push(run.id)
    const primary =
      options.find((o) => o.id === group.chosen) ??
      options.find((o) => o.status === 'review') ??
      options[0]
    replacements.set(run.id, primary.id)
    return options.map((o: LegacyRun) => {
      removed.add(o.id)
      o.historyNote = o.direction
      delete o.direction
      delete o.comparison
      delete o.exploreAgent
      delete o.previousFailures
      o.parent = o.fromOption ?? run.parent
      o.autonomy = run.autonomy
      if (o === primary) {
        for (const field of [
          'reviewMs',
          'reason',
          'decided',
          'followup',
          'handledSuggestions',
          'publicationFailures',
          'dismissed',
          'saveRegression',
          'refreshPending',
          'refreshIssue',
          'error',
        ] as const)
          if (field in run) Object.assign(o, { [field]: Reflect.get(run, field) as unknown })
      }
      if (busy(run) || busy(o) || (o.status === 'review' && !validReview(o))) stop(o)
      else if (o.status === 'review' && run.status !== 'review')
        o.status = o.id === group.chosen ? run.status : 'rejected'
      return o
    })
  })

  const resolve = (id: string) => replacements.get(id) ?? id
  const link = (source: string) => source.replace(/^[^/]+/, resolve)
  for (const r of state.runs as LegacyRun[]) {
    if (r.parent) r.parent = r.fromOption ?? resolve(r.parent)
    delete r.fromOption
    if (!replacements.size) continue
    for (const key of ['retryOf', 'afterApproval'] as const) if (r[key]) r[key] = resolve(r[key])
    if (r.refreshPending) r.refreshPending.approval = resolve(r.refreshPending.approval)
    if (r.dependsOn) r.dependsOn = r.dependsOn.map(resolve)
    if (r.handledSuggestions) r.handledSuggestions = r.handledSuggestions.map(link)
  }
  if (replacements.size) {
    for (const book of Object.values(legacy.memory ?? {})) {
      book.dismissed = book.dismissed.map(link)
      for (const rule of book.rules) rule.sources = rule.sources.map(link)
    }
    for (const book of Object.values(legacy.preferences ?? {}))
      for (const rule of book.rules) if (rule.source) rule.source = link(rule.source)
  }
  for (const s of legacy.autonomy?.sessions ?? []) {
    if (!s.ended && (paused.has(s.plan) || (s.building && removed.has(s.building)))) {
      if (s.discovery) removed.add(s.discovery.id)
      if (s.building) {
        const r = state.runs.find((r) => r.id === s.building)
        if (r && busy(r)) stop(r)
      }
      delete s.discovery
      delete s.building
      s.ended = Date.now()
      s.reason = interrupted
    }
    if (replacements.size)
      for (const f of s.findings) for (const i of f.ideas) if (i.run) i.run = resolve(i.run)
  }
  return { archived, removed, changed }
}
