import { viewsFor, type Project, type Run } from '../src/model.ts'

export type Role = 'build' | 'publish'
export type Job = { id: string; run: string; role: Role; deadline: number; claimed: boolean }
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
