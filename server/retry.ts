import { busy, atReviewLimit, type Project, type Run } from '../src/model.ts'
import type { RetryEdit } from './decision.ts'

// A retry is a new attempt at the same revision, never a child of a failed
// commit. Only a verified, still-open review can provide redirect context.
export function retryContext(
  runs: Run[],
  failed: Run,
  project: Project,
  base: string,
  branch: string,
  edit?: RetryEdit,
  repositories?: Run['repositories'],
) {
  if (failed.status !== 'failed' || project.id !== failed.project || project.disconnected)
    throw new Error('Only failed runs on a connected project can be retried.')
  const parent = failed.parent ? runs.find((r) => r.id === failed.parent) : undefined
  if (
    atReviewLimit({ runs }, project.id, parent?.id) ||
    runs.some((r) => r.project === project.id && busy(r) && !r.waitFor)
  )
    throw new Error('Finish this project’s current run or review first.')
  if (
    failed.parent &&
    (!parent ||
      parent.status !== 'review' ||
      parent.project !== project.id ||
      !parent.checks?.length ||
      !parent.candidate ||
      parent.branch !== branch)
  )
    throw new Error('The original review is no longer open.')
  if (
    parent &&
    !parent.repositories &&
    (failed.refresh ? base === parent.base || base === parent.candidate : base !== parent.base)
  )
    throw new Error('Branch changed. Open the original review to check for updates.')
  if (edit && (failed.refresh || failed.rerecord))
    throw new Error('Retry this review action without edits.')
  // Refreshes are checked against the entire parent by createTask. A plain
  // retry must preserve every original pin, including read-only sources.
  if (
    !edit &&
    !failed.refresh &&
    (failed.branch !== branch ||
      failed.base !== base ||
      failed.repositories?.length !== repositories?.length ||
      failed.repositories?.some((old, i) => {
        const current = repositories?.[i]
        return (
          !current ||
          current.id !== old.id ||
          current.branch !== old.branch ||
          current.base !== old.base
        )
      }))
  )
    throw new Error('Branch changed. Use Edit & retry to start from the latest commit.')
  if (
    !edit &&
    failed.profileVersion &&
    failed.profileVersion !== (project.version ?? project.id) &&
    !parent
  )
    throw new Error(
      'Project settings changed. Use Edit & retry to start with the current settings.',
    )
  const reuse = !edit && !failed.refresh && !failed.rerecord
  const saved = reuse ? failed.saved : undefined
  const requirements = reuse || failed.rerecord ? failed.requirements : undefined
  return {
    goal: edit?.goal ?? failed.goal,
    criteria: edit?.criteria ?? failed.criteria,
    parent: failed.parent,
    feedback: failed.feedback,
    region: failed.region,
    moment: failed.moment,
    refresh: failed.refresh,
    rerecord: failed.rerecord,
    preferences: edit ? undefined : (failed.preferences ?? []),
    visualRepair: edit ? undefined : failed.visualRepair,
    discussion: failed.discussion,
    replyTo: failed.replyTo,
    retryOf: failed.id,
    attempt: (failed.attempt ?? 1) + 1,
    saved,
    requirements,
    investigated: saved ? failed.investigated : undefined,
    proposal: saved ? failed.proposal : undefined,
    invalidProposal: saved ? failed.invalidProposal : undefined,
    native: saved ? failed.native : undefined,
    sceneModule: saved ? failed.sceneModule : undefined,
    builderReport: saved ? failed.builderReport : undefined,
    repaired: saved ? failed.repaired : undefined,
    resume: saved
      ? ('verification' as const)
      : requirements && !failed.rerecord
        ? ('build' as const)
        : undefined,
  }
}
export function dismiss(run: Run) {
  if (
    run.status !== 'failed' &&
    run.status !== 'answered' &&
    !(run.status === 'review' && run.error)
  )
    throw new Error('This warning is no longer active.')
  run.dismissed = true
}
