// Entrypoint of a disposable, uncredentialed Cloudflare container. The job
// runner and Playwright never execute a package manager or a project script.
import { createServer, type IncomingMessage } from 'node:http'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import type { WebRuntime } from '../src/model.ts'

const config = JSON.parse(process.env.RUNTIME_CONFIG!) as {
  web: WebRuntime
  entry: string
  setup?: string[]
  check?: string[]
}
const { web } = config
const root = mkdtempSync(join(realpathSync(tmpdir()), 'project-'))
const home = mkdtempSync(join(realpathSync(tmpdir()), 'home-'))
const origin = 'http://127.0.0.1:' + web.port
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
  error = stripVTControlCharacters(String((e as Error).message))
    .replaceAll(root, '<app>')
    .slice(-520)
  phase = 'failed'
}

async function command(stage: string, argv: string[], server = false) {
  phase = stage
  const child = spawn(argv[0], argv.slice(1), {
    env,
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let log = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      log = (log + data.toString()).slice(-8192)
    })
  const done = new Promise<void>((ok, reject) => {
    child.once('error', (e) => reject(new Error(stage + ' failed. ' + e.message)))
    child.once('exit', (code) => {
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
    if (child.pid)
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* exited */
      }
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
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}
function staticServer(dir: string) {
  const base = realpathSync(dir)
  if (base !== root && !base.startsWith(root + sep)) throw new Error('Invalid build directory.')
  createServer((req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url!, origin).pathname)
      const name = path.endsWith('/') ? path + 'index.html' : path
      const file = realpathSync(resolve(base, '.' + name))
      if (
        !file.startsWith(base + sep) ||
        !statSync(file).isFile() ||
        statSync(file).size > 12 * 1024 * 1024
      )
        throw new Error()
      res.setHeader('content-type', mime[extname(file)] ?? 'application/octet-stream')
      res.end(readFileSync(file))
    } catch {
      res.writeHead(404).end()
    }
  })
    .on('error', fail)
    .listen(web.port, '127.0.0.1')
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
    ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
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
  } else if (
    pkg &&
    Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }).length
  ) {
    throw new Error('Commit package-lock.json or pnpm-lock.yaml for reproducible installs.')
  }
  if (config.setup) await command('Setup', config.setup)
  const build = web.build ?? (pkg?.scripts?.build ? [manager, 'run', 'build'] : undefined)
  if (build) await command('Build', build)
  if (config.check) await command('Project checks', config.check)
  phase = 'Starting server'
  const output = ['dist', 'build', 'out'].find((name) => has(name + '/index.html'))
  if (web.start) await command('App server', web.start, true)
  else if (output) staticServer(join(root, output))
  else if (pkg?.scripts?.start) await command('App server', [manager, 'run', 'start'], true)
  else if (pkg?.scripts?.preview) await command('App server', [manager, 'run', 'preview'], true)
  else if (!build && config.entry.endsWith('.html') && has(config.entry)) {
    if (web.path === '/') route = '/' + config.entry
    staticServer(root)
  } else
    throw new Error(
      'No built index.html or start script. Set the server command in project settings.',
    )
  const until = Date.now() + 45000
  let last = ''
  while (Date.now() < until && !error) {
    try {
      const res = await fetch(origin + route, {
        redirect: 'manual',
        signal: AbortSignal.timeout(2000),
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
    'Server did not become ready on port ' +
      web.port +
      ' at ' +
      route +
      '.' +
      last +
      ' Check the command, port and path.',
  )
}

async function read(req: IncomingMessage, max: number) {
  const chunks: Buffer[] = []
  let total = 0
  for await (const part of req) {
    if ((total += part.length) > max) throw new Error('Request too large.')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
async function request(req: IncomingMessage) {
  const { path, method, headers, body } = JSON.parse((await read(req, 2 * 1024 * 1024)).toString())
  if (typeof path !== 'string' || !path.startsWith('/') || new URL(origin + path).origin !== origin)
    throw new Error('Invalid app URL.')
  const res = await fetch(origin + path, {
    method,
    headers,
    body: body ? Buffer.from(body, 'base64') : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(12000),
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
const control = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json')
  try {
    if (req.url === '/runtime/init' && req.method === 'PUT' && phase === 'waiting') {
      phase = 'Receiving sources'
      const data = await read(req, 64 * 1024 * 1024)
      void prepare(data).catch(fail)
    } else if (req.url === '/runtime/request' && req.method === 'POST' && phase === 'ready') {
      res.end(JSON.stringify(await request(req)))
      return
    } else if (req.url !== '/runtime/status' || req.method !== 'GET') {
      res.writeHead(400).end()
      return
    }
    res.end(JSON.stringify({ phase, error, checks, route, results }))
  } catch (e) {
    res.end(JSON.stringify({ error: (e as Error).message.slice(-400) }))
  }
})
// A forked test guest binds a private ephemeral port.
if (process.send) control.listen(0, '127.0.0.1', () => process.send!(control.address()))
else control.listen(8080, '0.0.0.0')
