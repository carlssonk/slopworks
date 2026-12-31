import { hasMedia, hasVideo } from '../src/verification.ts'
import { viewsFor, type Project, type Run } from '../src/model.ts'

export const repositoryName = /^[a-zA-Z0-9_-]+\/(?!\.{1,2}$)[a-zA-Z0-9_.-]+$/

export type Role = 'build' | 'publish'
// Keep the build role name for existing read-only Actions environments.
export type Job = {
  id: string
  run: string
  role: Role
  claimed: boolean
  deadline: number
  digest?: string
  runtime?: string
  runtimeRepo?: string
  repositories?: { path: string; write: boolean }[]
  test?: { project: Project; run: Run }
}
export type Assignment = {
  runtime?: 'container' | 'process'
  job: Job
  project: Project
  run: Run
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
