import { hasMedia, hasVideo } from '../src/verification.ts'
import type { Acceptance } from '../server/feature.ts'
import { viewsFor, type Project, type Run } from '../src/model.ts'

export const repositoryName = /^[a-zA-Z0-9_-]+\/(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/

export type Role = 'build' | 'publish'
export type Job = {
  upload?: { key: string; id: string }
  repositories?: { path: string; write: boolean }[]
  requests?: number
  discoveryDigest?: string
  suppliedFiles?: string[]

  id: string
  run: string
  role: Role
  deadline: number
  claimed: boolean
  runtime?: string
  runtimeRepo?: string
  machine?: string
  routineDigest?: string
  digest?: string
  handoff?: 'waiting' | 'generating' | 'ready'
  stage?: 'discover' | 'criteria' | 'build' | 'plan' | 'repair'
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
  discovery?: string
}

export function evidence(run: Run) {
  if (!hasMedia(run)) return []
  const files = viewsFor(run.recording?.kind).flatMap((view) =>
    ['before', 'after'].flatMap((side) =>
      (hasVideo(run) ? ['png', 'webm'] : ['png']).map((ext) => view + '-' + side + '.' + ext),
    ),
  )
  if (run.agentCapture) files.push(...captureFiles)
  return files
}
export const captureFiles = ['scene-capture-before.png', 'scene-capture-after.png']
export const bundle = 'candidate.bundle'

export function evidenceKey(run: Run, file: string) {
  return run.id + '/' + (run.evidenceRevision ? run.evidenceRevision + '/' : '') + file
}
