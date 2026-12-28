import type { Acceptance } from '../server/feature.ts'
import { viewsFor, type Project, type Run } from '../src/model.ts'

export const repositoryName = /^[a-zA-Z0-9_-]+\/(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/

export type Role = 'build' | 'publish'
export type Job = {
  id: string
  run: string
  role: Role
  deadline: number
  claimed: boolean
  runtime?: string
  machine?: string
  routineDigest?: string
  digest?: string
  handoff?: 'waiting' | 'generating' | 'ready'
  stage?: 'criteria' | 'build' | 'plan' | 'repair' | 'brief' | 'review' | 'visual'
  studio?: { sha?: string; changed?: string[]; failure?: string; code?: string }
  task?: string
  plans?: number
  repaired?: boolean
  requirements?: Acceptance
  response?: string
  verificationRetry?: boolean
  timeout?: number
}
export type Assignment = {
  job: Job
  project: Project
  run: Run
  parent?: Run
}

export function evidence(run: Run) {
  return viewsFor(run.recording?.kind).flatMap((view) =>
    ['before', 'after'].flatMap((side) =>
      (run.recording ? ['png', 'webm'] : ['png']).map((ext) => view + '-' + side + '.' + ext),
    ),
  )
}
export const bundle = 'candidate.bundle'

export function evidenceKey(run: Run, file: string) {
  return run.id + '/' + (run.studio ? run.candidate + '/' : '') + file
}
