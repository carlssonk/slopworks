import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Scope disposable copies to the work that owns them, including setup failures.
export function scratch(name: string, parent = realpathSync(tmpdir())) {
  const path = mkdtempSync(join(parent, name + '-'))
  return {
    path,
    [Symbol.dispose]() {
      rmSync(path, { recursive: true, force: true })
    },
  }
}

export function killGroup(pid: number | undefined, signal: NodeJS.Signals = 'SIGKILL') {
  if (!pid) return
  try {
    process.kill(-pid, signal)
  } catch {
    /* process already exited */
  }
}
