import { hasMedia, hasVideo } from '../src/verification.ts'
import type { Acceptance } from '../server/feature.ts'
import { viewsFor, type Project, type Run } from '../src/model.ts'

export const repositoryName = /^[a-zA-Z0-9_-]+\/(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/

export type Role = 'build' | 'publish'
// These fields belong to a specific implementation, including when a failed
// verification is resumed on another machine.
export function candidateNotes(run: Run) {
  return {
    candidate: run.candidate!,
    investigated: run.investigated,
    repaired: run.repaired,
    effort: run.effort,
    proposal: run.proposal,
    invalidProposal: run.invalidProposal,
    sceneModule: run.sceneModule,
    builderReport: run.builderReport,
  }
}
export type Job = {
  pollable?: boolean
  notes?: Partial<ReturnType<typeof candidateNotes>>
  upload?: { key: string; id: string }
  repositories?: { path: string; write: boolean }[]
  requests?: number
  sourceDigest?: string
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
  investigation?: 'build' | 'repair'
  stage?: 'investigate' | 'discover' | 'criteria' | 'build' | 'plan' | 'repair' | 'challenge'
  task?: string
  plans?: number
  repaired?: boolean
  requirements?: Acceptance
  response?: string
  verificationRetry?: boolean
  timeout?: number
}
export type Assignment = {
  runtime?: 'container' | 'process'
  job: Job
  project: Project
  run: Run
  parent?: Run
  inspection?: import('../server/inspection.ts').InspectionRequest
  review?: Run
  discovery?: { goal: string; rotation?: string }
}

export function evidence(run: Run) {
  if (!hasMedia(run)) return []
  const files = viewsFor(run.recording?.kind).flatMap((view) =>
    ['before', 'after'].flatMap((side) =>
      (hasVideo(run) ? ['png', 'webm'] : ['png']).map((ext) => view + '-' + side + '.' + ext),
    ),
  )
  if (run.agentCapture) files.push(...(run.agentCapture.id === 'agent' ? sceneFiles : captureFiles))
  return files
}
export const sceneFiles = ['scene-agent-before.png', 'scene-agent-after.png']
export const captureFiles = ['scene-capture-before.png', 'scene-capture-after.png']
export const bundle = 'candidate.bundle'

export function evidenceKey(run: Run, file: string) {
  return run.id + '/' + (run.evidenceRevision ? run.evidenceRevision + '/' : '') + file
}
