import { captures, reviewFiles } from '../server/media.ts'
import type { Project, Run } from '../src/model.ts'

export type Service = { fetch(input: string, init: RequestInit): Promise<Response> }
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
  job: Pick<Job, 'id' | 'role' | 'deadline'> & { test: boolean }
  project: Project
  run: Run
}
export function evidence(run: Run) {
  const files = reviewFiles(run)
  if (files.length && run.agentCapture)
    files.push(...(run.agentCapture.id === 'agent' ? sceneFiles : captureFiles))
  return files
}
const sceneFiles = captures('scene-agent', false)
const captureFiles = captures('scene-capture', false)
export const bundle = 'candidate.bundle'

export function evidenceKey(run: Run, file: string) {
  return run.id + '/' + (run.evidenceRevision ? run.evidenceRevision + '/' : '') + file
}
