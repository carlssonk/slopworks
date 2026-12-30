import { busy, openAnswer, replied, type Run, type State } from '../src/model.ts'

// A candidate can depend only on a commit already in the project branch.
// A pending sibling is never used as a base for another objective.
export function dependencies(state: State, project: string, branch: string, base: string) {
  const last = state.runs.find(
    (r) =>
      r.status === 'approved' &&
      r.project === project &&
      r.branch === branch &&
      r.candidate === base,
  )
  if (last) return [...(last.dependsOn ?? []), last.id]
}
export function afterApproval(state: State, approved: Run) {
  const head = approved.candidate
  if (!head || approved.status !== 'approved') return
  if (approved.repositories) {
    for (const r of state.runs)
      if (
        r.status === 'review' &&
        r.project === approved.project &&
        r.repositories?.some((repo) =>
          approved.repositories?.some((a) => a.id === repo.id && a.candidate),
        )
      )
        r.refreshIssue = 'Repository revisions changed. Open Approve to update this review.'
    return
  }
  for (const r of state.runs) {
    if (
      r.project !== approved.project ||
      r.branch !== approved.branch ||
      !['review', 'building', 'verifying'].includes(r.status) ||
      r.base === head
    )
      continue
    delete r.refreshIssue
    r.refreshPending = {
      approval: approved.id,
      head,
      version: state.projects.find((p) => p.id === approved.project)?.version ?? approved.project,
    }
  }
}
export function refreshFailure(state: State, run: Run) {
  if (!run.afterApproval || !run.parent) return
  const owner = state.runs.find((r) => r.id === run.parent && r.status === 'review')
  if (owner) owner.refreshIssue = run.error ?? 'Update interrupted. Reopen this change to retry.'
}

export function checkDependency(state: State, run: Run) {
  if (!run.waitFor) return
  const prior = state.runs.find((r) => r.id === run.waitFor)
  if (
    !prior ||
    prior.project !== run.project ||
    prior.branch !== run.branch ||
    prior.repositories ||
    run.repositories ||
    prior.waitFor ||
    run.screenshots ||
    !(busy(prior) || prior.status === 'review')
  )
    throw Error(
      'Choose an active task or pending review on this branch. Screenshots require an independent task.',
    )
}

// A revision replaces its parent. Keep waiting until that revision is approved.
export function resolveDependencies(state: State) {
  let changed = false
  for (const run of state.runs) {
    if (run.status !== 'queued' || !run.waitFor) continue
    let prior = state.runs.find((r) => r.id === run.waitFor)
    // A question to the owner is still the same task. Follow the reply.
    while (prior && (prior.status === 'revised' || replied(prior, state.runs))) {
      const parent: string = prior.id
      prior =
        prior.status === 'revised'
          ? state.runs.find(
              (r) => r.parent === parent && !['answered', 'failed', 'cancelled'].includes(r.status),
            )
          : replied(prior, state.runs)
      if (prior) run.waitFor = prior.id
      changed = true
    }
    if (prior && (busy(prior) || prior.status === 'review' || openAnswer(prior, state.runs)))
      continue
    if (prior?.status === 'approved' && prior.candidate) {
      run.base = prior.candidate
      run.dependsOn = [...(prior.dependsOn ?? []), prior.id]
    } else {
      run.status = 'cancelled'
      run.error = 'The prerequisite task was not approved.'
    }
    delete run.waitFor
    changed = true
  }
  return changed
}
