import { errorMessage } from '../src/errors.ts'
import { packageInfo } from './repository.ts'
import { assetTypes } from './media.ts'
import { killGroup } from './process.ts'
import { createServer } from 'node:http'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, rmSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import type { z } from 'zod'
import type { appRequest, runtimeConfig } from './contract.ts'

// The verifier and the guest container run identical project commands, collect
// identical logs and serve the same allowlisted browser responses.
export function runtime(config: z.output<typeof runtimeConfig>, signal: AbortSignal) {
  const groups = new Set<number>()
  let http: ReturnType<typeof createServer> | undefined
  const stop = () => {
    for (const pid of groups) killGroup(pid)
    groups.clear()
    http?.close()
    http?.closeAllConnections()
  }
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  const { web } = config
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'project-'))
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'home-'))
  let origin = 'http://127.0.0.1:' + web.port
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: process.env.PATH,
    GOMAXPROCS: process.env.GOMAXPROCS,
    CI: 'true',
    HOST: '127.0.0.1',
    PORT: String(web.port),
    NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
    npm_config_registry: 'https://registry.npmjs.org/',
    npm_config_fetch_retries: '1',
    npm_config_manage_package_manager_versions: 'false',
    npm_config_update_notifier: 'false',
  }
  const checks: string[] = []
  const results: { stage: string; args: string[]; code: number; output: string }[] = []
  let phase = 'waiting'
  let error = ''
  let route = web.path
  function fail(e: unknown) {
    if (error) return
    error = stripVTControlCharacters(errorMessage(e)).replaceAll(root, '<app>').slice(-520)
    phase = 'failed'
  }

  async function command(stage: string, argv: string[], server = false) {
    signal.throwIfAborted()
    phase = stage
    const child = spawn(argv[0], argv.slice(1), {
      env,
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    if (child.pid) groups.add(child.pid)
    let log = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data: Buffer) => {
        log = (log + data.toString()).slice(-8192)
      })
    const done = new Promise<void>((ok, reject) => {
      child.once('error', (e) => reject(new Error(stage + ' failed. ' + e.message)))
      child.once('exit', (code) => {
        if (child.pid) {
          groups.delete(child.pid)
          killGroup(child.pid)
        }
        if (!server && code !== null && (code === 0 || stage === 'Project checks')) {
          results.push({
            stage,
            args: argv,
            code,
            output: stripVTControlCharacters(log).replaceAll(root, '<app>').slice(-1200),
          })
          ok()
        } else
          reject(
            new Error(
              stage +
                ' exited (' +
                code +
                '). ' +
                log
                  .trim()
                  .split('\n')
                  .filter((line) => !line.trim().startsWith('at '))
                  .join('\n')
                  .slice(-380),
            ),
          )
      })
    })
    if (server) {
      void done.catch(fail)
      return
    }
    const timer = setTimeout(() => {
      fail(new Error(stage + ' timed out after 3 minutes.'))
      killGroup(child.pid)
    }, 180000)
    try {
      await done
    } finally {
      clearTimeout(timer)
    }
    if (error) throw new Error(error)
    const code = results.at(-1)!.code
    checks.push(stage + (code ? ' exited ' + code : ' passed'))
  }

  const mime: Record<string, string> = {
    ...assetTypes,
    '.css': 'text/css',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
  }
  async function staticServer(dir: string) {
    const base = realpathSync(dir)
    if (base !== root && !base.startsWith(root + sep)) throw new Error('Invalid build directory.')
    http = createServer((req, res) => {
      try {
        const path = decodeURIComponent(new URL(req.url ?? '/', origin).pathname)
        const name = path.endsWith('/') ? path + 'index.html' : path
        const file = realpathSync(resolve(base, '.' + name))
        if (!file.startsWith(base + sep)) throw new Error()
        const stat = statSync(file)
        if (!stat.isFile() || stat.size > 12 * 1024 * 1024) throw new Error()
        res.setHeader('content-type', mime[extname(file)] ?? 'application/octet-stream')
        res.end(readFileSync(file))
      } catch {
        res.writeHead(404).end()
      }
    }).on('error', fail)
    // Static builds need no user-visible port. Let the OS choose one so two
    // revisions or projects with identical settings can run concurrently.
    const server = http
    await new Promise<void>((ready, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => ready())
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('App server unavailable.')
    origin = 'http://127.0.0.1:' + address.port
  }

  async function prepare(archive: Buffer) {
    phase = 'Extract'
    execFileSync('tar', ['-xzf', '-', '-C', root], {
      input: archive,
      timeout: 30000,
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    const has = (path: string) => existsSync(join(root, path))
    const pkg = has('package.json')
      ? packageInfo(readFileSync(join(root, 'package.json'), 'utf8'), 'install')
      : undefined
    const pnpm = has('pnpm-lock.yaml')
    const npm = has('package-lock.json') || has('npm-shrinkwrap.json')
    if (pnpm && npm) throw new Error('Keep one lockfile, npm or pnpm.')
    const manager = pnpm ? 'pnpm' : 'npm'
    if (pkg && (npm || pnpm)) {
      await command(
        manager + ' install',
        pnpm
          ? ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts', '--reporter=append-only']
          : ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
      )
    } else if (pkg?.dependencies) {
      throw new Error('Commit package-lock.json or pnpm-lock.yaml for reproducible installs.')
    }
    if (config.setup) await command('Setup', config.setup)
    const script = (name: string) => (pkg?.scripts[name] ? [manager, 'run', name] : undefined)
    const build = web.build ?? script('build')
    if (build) await command('Build', build)
    if (config.check) await command('Project checks', config.check)
    signal.throwIfAborted()
    phase = 'Starting server'
    const output = ['dist', 'build', 'out'].find((name) => has(name + '/index.html'))
    // Never mistake an existing local app on the same port for this revision.
    const start = web.start ?? (output ? undefined : (script('start') ?? script('preview')))
    if (start) {
      await new Promise<void>((ready, reject) => {
        const probe = createServer()
        probe.once('error', () =>
          reject(
            Error(
              'Port ' +
                web.port +
                ' is unavailable. Stop the other server or choose another port in project settings.',
            ),
          ),
        )
        probe.listen(web.port, '127.0.0.1', () => probe.close(() => ready()))
      })
      signal.throwIfAborted()
      await command('App server', start, true)
    } else if (output) await staticServer(join(root, output))
    else if (!build && config.entry.endsWith('.html') && has(config.entry)) {
      if (web.path === '/') route = '/' + config.entry
      await staticServer(root)
    } else
      throw new Error(
        'No built index.html or start script. Set the server command in project settings.',
      )
    const until = Date.now() + 45000
    let last = ''
    while (Date.now() < until && !error) {
      signal.throwIfAborted()
      try {
        const res = await fetch(origin + route, {
          redirect: 'manual',
          signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
        })
        await res.body?.cancel()
        if (res.ok) {
          checks.push('App server ready')
          phase = 'ready'
          return
        }
        last = ' HTTP ' + res.status
      } catch {
        /* still starting */
      }
      await sleep(250)
    }
    throw new Error(
      error ||
        'Server did not become ready on port ' +
          web.port +
          ' at ' +
          route +
          '.' +
          last +
          ' Check the command, port and path.',
    )
  }

  async function request({ path, method, headers, body }: z.output<typeof appRequest>) {
    signal.throwIfAborted()
    if (!path.startsWith('/') || new URL(origin + path).origin !== origin)
      throw new Error('Invalid app URL.')
    const res = await fetch(origin + path, {
      method,
      headers,
      body: body ? Buffer.from(body, 'base64') : undefined,
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })
    const chunks: Uint8Array[] = []
    let total = 0
    if (res.body)
      for await (const chunk of res.body) {
        if ((total += chunk.byteLength) > 12 * 1024 * 1024)
          throw new Error('App response exceeds 12 MiB.')
        chunks.push(chunk)
      }
    const allowed = ['content-type', 'location', 'set-cookie', 'cache-control', 'content-language']
    return {
      status: res.status,
      headers: Object.fromEntries([...res.headers].filter(([key]) => allowed.includes(key))),
      body: Buffer.concat(chunks).toString('base64'),
    }
  }

  return {
    prepare,
    fail,
    request,
    receiving() {
      phase = 'Receiving sources'
    },
    status() {
      return { phase, error, checks, route, results }
    },
    close() {
      signal.removeEventListener('abort', stop)
      stop()
      for (const path of [root, home]) rmSync(path, { recursive: true, force: true, maxRetries: 3 })
    },
  }
}
