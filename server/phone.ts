import { randomBytes, createHash } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createServer, type Server } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { generateVAPIDKeys, sendNotification, type PushSubscription } from 'web-push'
import { toDataURL } from 'qrcode'
import { z } from 'zod'
import type { Alert } from './tasks.ts'
import { findProgram } from './agent.ts'
import { ownerSession } from '../cloud/access.ts'
import type { PhoneSite } from './phone-site.ts'

export const phoneCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['pair', 'enable', 'disable']) }),
  z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
])
export type PhoneCommand = z.output<typeof phoneCommand>
export type PhoneState = ReturnType<Phone['status']> & { code?: string; qr?: string }

const month = 30 * 24 * 60 * 60
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const subscription = z.strictObject({
  endpoint: z
    .string()
    .max(2048)
    .refine((raw) => {
      try {
        const url = new URL(raw)
        return (
          url.protocol === 'https:' &&
          !url.port &&
          !url.username &&
          !url.password &&
          !url.hash &&
          url.href === raw &&
          /^(fcm\.googleapis\.com|web\.push\.apple\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(
            url.hostname,
          )
        )
      } catch {
        return false
      }
    }, 'Unsupported push service.'),
  keys: z.strictObject({
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  }),
  expirationTime: z.number().nullable().optional(),
})
interface Device {
  id: string
  name: string
  digest: string
  expires: number
  subscription?: PushSubscription
}
type Data = {
  origin: string
  policy?: string
  disabled?: boolean
  revoked?: { digest: string; expires: number }[]
  devices: Device[]
  keys?: ReturnType<typeof generateVAPIDKeys>
}
type PhoneOptions = {
  site?: PhoneSite
  origin?: string
  port?: number
  binary?: string
  push?: typeof sendNotification
}

function httpsOrigin(value: string) {
  const u = new URL(value)
  if (u.protocol !== 'https:' || u.origin !== value.replace(/\/$/, ''))
    throw Error('Use an HTTPS origin without a path.')
  return u.origin
}
export const cookieName = '__Host-slopworks'
export const cookieOptions = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'Strict',
  maxAge: month,
} as const

// The desktop server never accepts requests for the phone host. This listener
// receives only HTTPS proxy traffic forwarded to its own loopback port.
export class Phone {
  private server?: Server
  private tunnel?: ChildProcess
  private data?: Data
  private pairing?: { code: string; expires: number; remaining: number }
  private file: string
  private tunnelToken: string
  private tunnelError?: string
  private fixed?: string
  private policy?: string
  private port: number
  private starting = false
  constructor(
    dir: string,
    private options: PhoneOptions = {},
  ) {
    this.file = join(dir, 'phone.json')
    this.tunnelToken = join(dir, 'phone-tunnel.token')
    const { site } = options
    const origin = site?.SLOPWORKS_URL ?? options.origin ?? process.env.SLOPWORKS_PHONE_ORIGIN
    if (site)
      this.policy = hash(
        JSON.stringify([site.ACCESS_TEAM, site.ACCESS_AUD, site.OWNER_EMAIL.toLowerCase()]),
      )
    this.fixed = origin ? httpsOrigin(origin) : undefined
    this.port = options.port ?? Number(process.env.SLOPWORKS_PHONE_PORT ?? 4319)
  }
  private get binary() {
    const local = resolve(import.meta.dirname, '../.slopworks-local/bin/cloudflared')
    return this.options.binary ?? (existsSync(local) ? local : findProgram('cloudflared'))
  }
  private save() {
    if (!this.fixed || !this.data) return
    writeFileSync(this.file + '.tmp', JSON.stringify(this.data), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
  get origin() {
    return this.data?.origin
  }
  get signIn() {
    return this.policy ? this.fixed + '/mac/' : undefined
  }
  private saved() {
    if (!this.fixed || !existsSync(this.file)) return
    const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Data
    return saved.origin === this.fixed && saved.policy === this.policy ? saved : undefined
  }
  get enabled() {
    const saved = this.saved()
    return !!saved && !saved.disabled
  }
  get listenerPort() {
    const address = this.server?.address()
    return address && typeof address !== 'string' ? address.port : undefined
  }
  status() {
    return {
      origin: this.origin,
      fixed: this.fixed,
      signIn: this.signIn,
      tunnelError: this.tunnelError,
      resume: this.enabled,
      available: !!this.fixed || !!this.binary,
      port: this.fixed ? this.port : undefined,
      devices: this.devices().map(({ id, name, expires, subscription }) => ({
        id,
        name,
        expires,
        notifications: !!subscription,
      })),
      pairingExpires:
        this.pairing && this.pairing.expires > Date.now() ? this.pairing.expires : undefined,
    }
  }
  async start(fetch: (request: Request) => Promise<Response> | Response) {
    if (this.starting) throw Error('Phone access is starting.')
    if (this.data) return
    this.starting = true
    const server = createServer(getRequestListener(fetch))
    this.server = server
    try {
      server.listen(this.fixed ? this.port : 0, '127.0.0.1')
      await once(server, 'listening')
      const origin = this.fixed ?? (await this.quickTunnel())
      if (this.server !== server) throw Error('Phone access stopped.')
      this.data = this.saved() ?? { origin, devices: [], policy: this.policy }
      delete this.data.disabled
      this.tunnelError = undefined
      if (this.signIn && existsSync(this.tunnelToken)) this.privateTunnel()
      this.save()
    } catch (error) {
      this.shutdown()
      throw error
    } finally {
      this.starting = false
    }
  }
  // A named private tunnel can also run as an existing system service.
  // Only manage the child process when the owner supplied its token file.
  private privateTunnel() {
    const binary = this.binary
    if (!binary) throw Error('Run pnpm setup:phone on the Mac first.')
    const child = spawn(
      binary,
      ['tunnel', '--no-autoupdate', 'run', '--token-file', this.tunnelToken],
      {
        env: { HOME: process.env.HOME, PATH: process.env.PATH },
        stdio: 'ignore',
      },
    )
    this.tunnel = child
    const stopped = () => {
      if (this.tunnel !== child) return
      this.tunnelError = 'The private tunnel stopped. Check the tunnel token and try again.'
      this.shutdown()
    }
    child.once('error', stopped)
    child.once('exit', stopped)
  }
  private async quickTunnel() {
    const binary = this.binary
    if (!binary) throw Error('Run pnpm setup:phone on the Mac first.')
    const child = spawn(
      binary,
      ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + this.listenerPort],
      {
        env: { HOME: process.env.HOME, PATH: process.env.PATH },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    this.tunnel = child
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => failed(), 30000)
      const failed = () => {
        clearTimeout(timer)
        if (this.tunnel === child) this.shutdown()
        reject(
          Error(
            'Could not open the temporary Cloudflare link. Check the Mac’s connection or configure a private HTTPS address.',
          ),
        )
      }
      let output = ''
      function scan(data: Buffer) {
        output = (output + data.toString()).slice(-4000)
        const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|/])/.exec(output)
        if (match) {
          clearTimeout(timer)
          resolve(match[0])
        }
      }
      child.stdout.on('data', scan)
      child.stderr.on('data', scan)
      child.once('error', failed)
      child.once('exit', failed)
    })
  }
  shutdown() {
    this.pairing = undefined
    this.data = undefined
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = undefined
    const child = this.tunnel
    this.tunnel = undefined
    if (child) child.kill('SIGTERM')
  }
  disable() {
    this.tunnelError = undefined
    try {
      const current = this.data ?? this.saved()
      if (this.signIn && current) {
        // A subsequent enable must not restore a signed-out browser.
        this.data = {
          origin: current.origin,
          policy: current.policy,
          disabled: true,
          devices: [],
          revoked: [
            ...(current.revoked ?? []),
            ...current.devices.map(({ digest, expires }) => ({ digest, expires })),
          ].filter((d) => d.expires > Date.now()),
        }
        this.save()
      } else rmSync(this.file, { force: true })
    } finally {
      this.shutdown()
    }
  }
  async issue() {
    if (this.signIn) throw Error('Use email sign-in.')
    if (!this.origin) throw Error('Start phone access first.')
    const code = randomBytes(10).toString('hex').toUpperCase()
    const expires = Date.now() + 5 * 60000
    this.pairing = { code, expires, remaining: 8 }
    const qr = await toDataURL(this.origin + '/#pair=' + code, { width: 320, margin: 3 })
    return { ...this.status(), qr, code: code.match(/.{4}/g)!.join('-') }
  }
  private devices() {
    if (!this.data) return []
    this.data.devices = this.data.devices.filter((d) => d.expires > Date.now())
    return this.data.devices
  }
  pair(raw: unknown) {
    if (this.signIn) throw Error('Use email sign-in.')
    const { code, name } = z
      .strictObject({ code: z.string().max(40), name: z.string().trim().min(1).max(64) })
      .parse(raw)
    const pairing = this.pairing
    if (
      !this.data ||
      !pairing ||
      pairing.expires <= Date.now() ||
      pairing.remaining-- <= 0 ||
      code.replace(/[\s-]/g, '').toUpperCase() !== pairing.code
    ) {
      if (pairing && pairing.remaining <= 0) this.pairing = undefined
      throw Error('This code is invalid or expired. Get a new one on the Mac.')
    }
    const token = randomBytes(32).toString('base64url')
    this.pairing = undefined
    this.devices().unshift({
      id: crypto.randomUUID(),
      name,
      digest: hash(token),
      expires: Date.now() + month * 1000,
    })
    this.save()
    return token
  }
  device(token?: string) {
    return !this.signIn && token ? this.devices().find((d) => d.digest === hash(token)) : undefined
  }
  async signedIn(req: Request) {
    const data = this.data
    const site = this.options.site
    if (!data || !site) return
    const session = await ownerSession(req, site)
    if (!session || data !== this.data) return
    // Keep only a fingerprint. Revoking a session must also prevent the
    // next feed refresh from silently registering the same assertion again.
    const digest = hash(req.headers.get('cf-access-jwt-assertion')!)
    data.revoked = data.revoked?.filter((item) => item.expires > Date.now())
    if (data.revoked?.some((item) => item.digest === digest)) return
    const known = this.devices().find((d) => d.digest === digest)
    if (known) return known
    if (req.method !== 'GET' || new URL(req.url).pathname !== '/api/state') return
    const name =
      /iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(
        req.headers.get('user-agent') ?? '',
      )?.[0] ?? 'Browser'
    const device = { id: crypto.randomUUID(), name, digest, expires: session.expires }
    data.devices.unshift(device)
    this.save()
    return device
  }
  revoke(id: string) {
    const device = this.devices().find((d) => d.id === id)
    if (!device || !this.data) return
    if (this.signIn) {
      this.data.revoked ??= []
      this.data.revoked.push({ digest: device.digest, expires: device.expires })
    }
    this.data.devices = this.data.devices.filter((d) => d !== device)
    this.save()
  }
  notifications(device: Device) {
    if (!this.data) throw Error('Phone access stopped.')
    if (!this.data.keys) {
      this.data.keys = generateVAPIDKeys()
      this.save()
    }
    return { key: this.data.keys.publicKey, enabled: !!device.subscription }
  }
  subscribe(device: Device, raw: unknown) {
    device.subscription = raw === null ? undefined : subscription.parse(raw)
    // An email session can be renewed on a browser that already has push.
    // Send at most one copy and let sign-out remove the new session's alerts.
    if (device.subscription) {
      for (const other of this.devices())
        if (other !== device && other.subscription?.endpoint === device.subscription.endpoint)
          delete other.subscription
    }
    this.save()
  }
  async notify(alert: Alert) {
    const keys = this.data?.keys
    if (!keys || !this.origin) return
    const vapidDetails = { subject: this.origin, ...keys }
    await Promise.all(
      this.devices().map(async (device) => {
        const sub = device.subscription
        if (!sub) return
        try {
          await (this.options.push ?? sendNotification)(sub, JSON.stringify(alert), {
            TTL: 3600,
            timeout: 10000,
            vapidDetails,
          })
        } catch (error) {
          if (
            [404, 410].includes((error as { statusCode: number }).statusCode) &&
            device.subscription === sub
          ) {
            delete device.subscription
            this.save()
          }
        }
      }),
    )
  }
}
