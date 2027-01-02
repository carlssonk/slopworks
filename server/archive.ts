import { scratch } from './process.ts'
import { execFileSync } from 'node:child_process'
import { snapshot } from './git.ts'
import type { Project } from '../src/model.ts'

export async function archive(p: Project, sha: string, signal: AbortSignal) {
  using temp = scratch('slopworks-export')
  const dir = temp.path
  await snapshot(p, sha, dir, signal, true)
  signal.throwIfAborted()
  return execFileSync('tar', ['-czf', '-', '-C', dir, '.'], {
    env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  })
}
