import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Serialize stale PID recovery with an OS-backed lock. A crash releases the
// transaction automatically, including a crash during PID file replacement.
export function lockRunner(dir: string) {
  const file = join(dir, 'runner.pid')
  const guard = new DatabaseSync(join(dir, 'runner-lock.sqlite'))
  const occupied = () => Error('Slopworks already has a runner using ' + dir)
  try {
    try {
      guard.exec('BEGIN IMMEDIATE')
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5) throw occupied()
      throw error
    }
    // Older releases only hold runner.pid. Never evict a live runner.
    if (existsSync(file)) {
      const pid = Number(readFileSync(file, 'utf8'))
      if (Number.isSafeInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0)
          throw occupied()
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        }
      }
      rmSync(file)
    }
    writeFileSync(file, String(process.pid), { flag: 'wx' })
  } catch (error) {
    guard.close()
    throw error
  }
  process.once('exit', () => {
    try {
      if (existsSync(file) && readFileSync(file, 'utf8') === String(process.pid)) rmSync(file)
    } finally {
      guard.close()
    }
  })
}
