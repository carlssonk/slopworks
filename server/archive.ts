import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { snapshot } from './git.ts'
import type { Project } from '../src/model.ts'

export async function archive(p: Project, sha: string, signal: AbortSignal) {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-export-'))
  try {
    await snapshot(p, sha, dir, signal, true)
    signal.throwIfAborted()
    return execFileSync('tar', ['-czf', '-', '-C', dir, '.'], {
      env: { PATH: process.env.PATH, COPYFILE_DISABLE: '1' },
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60000,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
