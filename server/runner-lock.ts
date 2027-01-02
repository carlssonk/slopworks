import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export class RunnerBusy extends Error {
  readonly pid?: number
  constructor(dir: string, pid?: number) {
    super(
      'Slopworks is already using ' +
        dir +
        (pid ? ' (PID ' + pid + ')' : '') +
        '. Stop the existing server before restarting.',
    )
    this.pid = pid
  }
}

function readPid(file: string) {
  try {
    const pid = Number(readFileSync(file, 'utf8'))
    return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}

// Serialize stale PID recovery with an OS-backed lock. A crash releases the
// transaction automatically, including a crash during PID file replacement.
export function lockRunner(dir: string) {
  const file = join(dir, 'runner.pid')
  const guard = new DatabaseSync(join(dir, 'runner-lock.sqlite'))
  try {
    try {
      guard.exec('BEGIN IMMEDIATE')
    } catch (error) {
      if ((error as { errcode?: number }).errcode === 5) throw new RunnerBusy(dir, readPid(file))
      throw error
    }
    // Older releases only hold runner.pid. Never evict a live runner.
    if (existsSync(file)) {
      const pid = readPid(file)
      if (pid) {
        try {
          process.kill(pid, 0)
          throw new RunnerBusy(dir, pid)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        }
      }
      rmSync(file, { force: true })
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
