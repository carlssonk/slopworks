import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { buildVite } from './vite.ts'
import { snapshot } from './git.ts'
import type { Project } from '../src/model.ts'

// No shell, inherited credentials, checkout mounts or network in project commands.
function launch(root: string, [name, ...args]: string[]) {
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name))
    throw new Error('Use an executable name followed by separate arguments.')
  const exe = name === 'node' ? realpathSync(process.execPath) : '/usr/bin/' + name
  if (process.platform === 'darwin') {
    const profile = `(version 1)(deny default)
      (allow process-exec sysctl-read file-read-metadata)
      (allow file-read* (literal "/") (subpath "/usr") (subpath "/System") (subpath "/opt/homebrew/Cellar")
        (literal (param "EXE")) (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom"))
      (allow file-read* file-write* (subpath (param "ROOT")))`
    return [
      '/usr/bin/sandbox-exec',
      '-D',
      'ROOT=' + root,
      '-D',
      'EXE=' + exe,
      '-p',
      profile,
      exe,
      ...args,
    ]
  }
  if (process.platform === 'linux' && existsSync('/usr/bin/bwrap')) {
    return [
      '/usr/bin/bwrap',
      '--unshare-all',
      '--die-with-parent',
      '--new-session',
      '--ro-bind',
      '/usr',
      '/usr',
      ...['/bin', '/lib', '/lib64'].flatMap((dir) =>
        existsSync(dir) ? ['--ro-bind', dir, dir] : [],
      ),
      ...(exe.startsWith('/usr/') ? [] : ['--ro-bind', exe, exe]),
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--bind',
      root,
      root,
      '--chdir',
      root,
      '--',
      exe,
      ...args,
    ]
  }
  throw new Error('Local commands require sandbox-exec on macOS or Bubblewrap on Linux.')
}

export async function execute(root: string, command: string[], signal: AbortSignal) {
  const { code, output } = await commandResult(root, command, signal)
  if (code !== 0) throw Error(command[0] + ' exited with ' + code + ' ' + output.slice(-400))
  return output
}

// An exit code is a result only when the program actually ran to completion.
// Signals, timeouts and sandbox errors are execution failures.
export async function commandResult(root: string, command: string[], signal: AbortSignal) {
  signal.throwIfAborted()
  const [file, ...args] = launch(root, command)
  return new Promise<{ code: number; output: string }>((resolve, reject) => {
    const task = spawn(file, args, {
      cwd: root,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: root,
        TMPDIR: root,
        LANG: 'C',
        NO_COLOR: '1',
        OPENSSL_CONF: '/dev/null',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    const parts: Buffer[] = []
    let size = 0
    let failure = ''
    function killGroup() {
      if (task.pid) {
        try {
          process.kill(-task.pid, 'SIGKILL')
        } catch {
          /* Already exited. */
        }
      }
    }
    function stop(message: string) {
      failure ||= message
      killGroup()
    }
    const cancel = () => stop('Command stopped.')
    const timeout = setTimeout(() => stop('Command exceeded 30 seconds.'), 30000)
    signal.addEventListener('abort', cancel, { once: true })
    for (const stream of [task.stdout, task.stderr])
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 64 * 1024) stop('Command output exceeded 64 KiB.')
        else parts.push(chunk)
      })
    task.on('error', (e) => {
      failure = e.message
    })
    task.once('close', (code, reason) => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      const text = Buffer.concat(parts).toString()
      const output = stripVTControlCharacters(text).replaceAll('\r\n', '\n')
      // The launcher can fail with the very exit code an owner expects the
      // application to return. Its diagnostics cannot establish a reproduction.
      if (code !== 0 && /^(?:bwrap|sandbox-exec):/m.test(output)) {
        const hint =
          file === '/usr/bin/bwrap'
            ? 'Use a Linux runner with Bubblewrap and user namespaces enabled.'
            : 'Check sandbox-exec and the configured executable.'
        failure ||= 'Command isolation failed. ' + hint + ' ' + output.slice(-400)
      }
      if (failure || code === null)
        reject(
          new Error(
            failure || command[0] + ' exited with ' + (code ?? reason) + ' ' + output.slice(-400),
          ),
        )
      else resolve({ code, output })
    })
  })
}

export async function inSnapshot<T>(
  p: Project,
  sha: string,
  signal: AbortSignal,
  run: (root: string, vite: boolean) => Promise<T>,
  onCommand?: (label: string, argv: string[], code: number, output: string) => void,
) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-run-'))
  try {
    signal.throwIfAborted()
    await snapshot(p, sha, root, signal)
    async function runCommand(label: string, args: string[]) {
      const { code, output } = await commandResult(root, args, signal)
      onCommand?.(label, args, code, output)
      if (code !== 0 && (label !== 'Project check' || !onCommand))
        throw Error(args[0] + ' exited with ' + code + ' ' + output.slice(-400))
    }
    if (p.runner?.setup) await runCommand('Setup', p.runner.setup)
    const served = await buildVite(p, root, signal, (_, args) => runCommand('Vite build', args))
    if (p.runner?.check) await runCommand('Project check', p.runner.check)
    signal.throwIfAborted()
    return await run(served, served !== root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
