// Optional, project-local install. Download only a known Cloudflare release,
// verify it before extraction, and never start the tunnel during setup.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const version = '2026.12.2'
const hashes: Record<string, string> = {
  'darwin-arm64': '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3',
  'darwin-amd64': 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97',
  'linux-arm64': '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947',
  'linux-amd64': '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2',
}
const target = process.platform + '-' + (process.arch === 'x64' ? 'amd64' : process.arch)
if (!hashes[target]) throw Error('Install cloudflared from Cloudflare for this platform.')
const name = 'cloudflared-' + target + (process.platform === 'darwin' ? '.tgz' : '')
const url = 'https://github.com/cloudflare/cloudflared/releases/download/' + version + '/' + name
const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
if (!response.ok) throw Error('Could not download cloudflared. HTTP ' + response.status)
const bytes = Buffer.from(await response.arrayBuffer())
if (createHash('sha256').update(bytes).digest('hex') !== hashes[target])
  throw Error('The cloudflared checksum did not match.')
const bin = resolve(import.meta.dirname, '../.slopworks-local/bin')
mkdirSync(bin, { recursive: true, mode: 0o700 })
const tmp = mkdtempSync(join(bin, '.install-'))
try {
  const data =
    process.platform === 'darwin'
      ? execFileSync('tar', ['-xzOf', '-', 'cloudflared'], { input: bytes, maxBuffer: 160_000_000 })
      : bytes
  const path = join(tmp, 'cloudflared')
  writeFileSync(path, data, { mode: 0o700 })
  console.log(execFileSync(path, ['--version'], { encoding: 'utf8' }).trim())
  renameSync(path, join(bin, 'cloudflared'))
  console.log('Installed for Slopworks. Open Settings → Connect phone to start sharing.')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
