import { useEffect, useState } from 'react'
import { Bell, ChevronRight, LogOut, Smartphone, QrCode, Mail, Laptop, X } from 'lucide-react'
import { request } from './request'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Brand, Modal } from './shared'
import './phone.css'

type PhoneState = {
  available: boolean
  origin?: string
  fixed?: string
  signIn?: string
  resume?: boolean
  tunnelError?: string
  port?: number
  pairingExpires?: number
  code?: string
  qr?: string
  devices: { id: string; name: string; expires: number; notifications: boolean }[]
}

const scanned = /^#pair=([A-Fa-f0-9]{20})$/.exec(location.hash)?.[1]
if (scanned) history.replaceState(null, '', location.pathname)

async function leaveSite(signInAgain = false) {
  // The Mac can be unreachable. Stop push on this browser independently,
  // but never let a stalled push service prevent Access from logging out.
  async function stopPush() {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (!registration || registration.scope !== new URL('./', location.href).href) return
    const sub = await registration.pushManager?.getSubscription()
    await sub?.unsubscribe()
  }
  await Promise.race([stopPush().catch(() => {}), new Promise((done) => setTimeout(done, 1000))])
  const next = signInAgain ? '?returnTo=' + encodeURIComponent(location.origin + '/mac/') : ''
  location.replace('/cdn-cgi/access/logout' + next)
}

export function PhoneGate({ access }: { access: 'required' | 'offline' | 'expired' }) {
  const away = access === 'offline'
  const ended = access === 'required'
  return (
    <main className="pair-page">
      <section className="card" role="status">
        <Brand />
        <h1>{away ? 'Can’t reach your Mac' : 'Session ended'}</h1>
        <p>
          {away
            ? 'You’re signed in. Your tasks and reviews will appear here when the Mac reconnects.'
            : 'Sign in with the owner email to open your tasks and reviews.'}
        </p>
        <Button onClick={() => (ended ? void leaveSite(true) : location.reload())}>
          {away ? 'Try again' : 'Sign in again'}
        </Button>
        {away && (
          <>
            <a href="/">Open hosted reviews</a>
            <Button variant="ghost" onClick={() => void leaveSite()}>
              Sign out of Cloudflare Access
            </Button>
          </>
        )}
        {ended && <p>This signs you out of Cloudflare Access before you sign in again.</p>}
      </section>
    </main>
  )
}

export function PairPhone() {
  const [code, setCode] = useState(scanned ?? '')
  const [name, setName] = useState(
    /iPhone|iPad|Android/.exec(navigator.userAgent)?.[0] ?? 'My phone',
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <main className="pair-page">
      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            await request('phone/pair', { code, name })
            try {
              sessionStorage.setItem('slopworks.paired', 'yes')
            } catch {
              /* optional welcome panel */
            }
            location.reload()
          } catch (e) {
            setError((e as Error).message)
            setBusy(false)
          }
        }}
      >
        <Brand />
        <h1>Pair with Slopworks</h1>
        <p>
          {scanned
            ? 'Confirm to connect to the Mac that showed this code.'
            : 'Open Settings → Connect phone on your Mac to get a new code.'}
        </p>
        <label>
          Device name
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={64} />
        </label>
        <label>
          Pairing code
          <Input
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Enter code from Mac"
            required
            maxLength={40}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy || !name.trim() || !code.trim()}>
          {busy ? 'Connecting…' : 'Pair this phone'}
        </Button>
        <p>Only pair a device you trust. It can start coding tasks and approve changes.</p>
      </form>
    </main>
  )
}

// The hosted app and Mac route deploy independently. Discover the route
// only when opening Settings, without touching the Mac or creating a session.
export function MacFeedLink() {
  const [present, show] = useState(false)
  useEffect(() => {
    if (location.protocol !== 'https:') return
    const controller = new AbortController()
    void fetch('/mac/', { method: 'HEAD', redirect: 'error', signal: controller.signal })
      .then((r) => show(r.ok && r.headers.get('X-Slopworks-Feed') === 'mac'))
      .catch(() => {})
    return () => controller.abort()
  }, [])
  if (!present) return null
  return (
    <button className="pilot-option" onClick={() => location.assign('/mac/')}>
      <Laptop />
      <span>
        <strong>Open Mac feed</strong>
        <small>Send tasks and review local changes</small>
      </span>
      <ChevronRight />
    </button>
  )
}

export function PhoneLink({ onClick }: { onClick: () => void }) {
  return (
    <button className="pilot-option" onClick={onClick}>
      <Smartphone />
      <span>
        <strong>Connect phone</strong>
        <small>Set up sign-in or manage access</small>
      </span>
      <ChevronRight />
    </button>
  )
}

export function PhoneSettings({ close }: { close: () => void }) {
  const [state, set] = useState<PhoneState>()
  const [error, setError] = useState('')
  const [busy, working] = useState(false)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    let live = true
    const refresh = async () => {
      try {
        const data: PhoneState = await request('phone')
        if (live)
          set((old) =>
            old?.code && data.pairingExpires === old.pairingExpires ? { ...old, ...data } : data,
          )
      } catch (e) {
        if (live) setError((e as Error).message)
      }
    }
    void refresh()
    const poll = setInterval(refresh, 3500)
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => {
      live = false
      clearInterval(poll)
      clearInterval(timer)
    }
  }, [])
  async function manage(action: string, id?: string) {
    working(true)
    setError('')
    try {
      set(await request('phone', { action, id }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      working(false)
    }
  }
  const time = Math.min(300, Math.max(0, Math.ceil(((state?.pairingExpires ?? 0) - now) / 1000)))
  return (
    <Modal title="Connect phone" close={close}>
      {error && <p role="alert">{error}</p>}
      {!state && !error && <p>Checking access…</p>}
      {state && (
        <>
          {state.tunnelError && <p role="alert">{state.tunnelError}</p>}
          {state.signIn && (
            <div className="phone-site">
              <strong className="row">
                <Mail />
                {state.origin ? 'Email sign-in is on' : 'Sign in with email'}
              </strong>
              <p>
                Open this address on your phone. Enter the owner email and use the code from your
                inbox.
              </p>
              <code>{state.signIn}</code>
              <p>
                Anyone signed in as the owner can start coding tasks and approve changes. Keep this
                Mac awake and connected.
              </p>
            </div>
          )}
          {!state.origin && !state.signIn && (
            <>
              <p>
                Start tasks, review changes and approve releases from your phone. Keep Slopworks
                running and the Mac awake.
              </p>
              <details className="phone-proxy">
                <summary>Sign in by email from anywhere</summary>
                <p>
                  Connect your Slopworks site to this Mac once. Then open the site on your phone and
                  enter a code from your inbox.
                </p>
                <p>
                  See <code>docs/phone.md</code> for the one-time Cloudflare setup.
                </p>
              </details>
              {state.fixed ? (
                <p>
                  Use your HTTPS proxy at <code>{state.fixed}</code> forwarding to{' '}
                  <code>127.0.0.1:{state.port}</code>.
                </p>
              ) : (
                <p>
                  Cloudflare handles traffic for the temporary link. The pairing page is public.
                  Review data requires a paired device. The link expires when the server stops.
                </p>
              )}
              {!state.fixed && (
                <details className="phone-proxy">
                  <summary>Use a stable private address</summary>
                  <p>
                    For a permanent Home Screen shortcut, forward a trusted HTTPS address to{' '}
                    <code>127.0.0.1:4319</code>. With Tailscale on both devices, run{' '}
                    <code>tailscale serve 4319</code> on this Mac.
                  </p>
                  <p>Restart Slopworks with the address Tailscale shows.</p>
                  <code>SLOPWORKS_PHONE_ORIGIN=https://your-mac.example.ts.net pnpm dev</code>
                </details>
              )}
              {!state.available && (
                <p>
                  Run <code>pnpm setup:phone</code> on this Mac to install the Cloudflare helper, or
                  configure a private HTTPS address.
                </p>
              )}
            </>
          )}
          {state.origin && !state.signIn && (
            <div className="pair-info">
              {state.qr && time > 0 ? (
                <>
                  <img className="qr" src={state.qr} alt="Scan to pair with Slopworks" />
                  <strong>Scan with your phone camera</strong>
                  <p>
                    One use · {Math.floor(time / 60)}:{String(time % 60).padStart(2, '0')} remaining
                  </p>
                  <code>{state.code}</code>
                </>
              ) : (
                <strong className="row">
                  <i className="dot" />
                  Phone access is on
                </strong>
              )}
              <code>{state.origin}</code>
              <p>
                {state.fixed
                  ? 'Devices stay paired for 30 days.'
                  : 'Restarting Slopworks closes this temporary link.'}{' '}
                Only share the code with your own device.
              </p>
            </div>
          )}
          {state.devices.length > 0 && (
            <div className="device-list">
              {state.devices.map((d) => (
                <div className="row" key={d.id}>
                  <Smartphone />
                  <div>
                    <strong>{d.name}</strong>
                    <p>
                      {d.notifications ? 'Alerts on · ' : ''}Until{' '}
                      {state.signIn
                        ? new Date(d.expires).toLocaleString(undefined, {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : new Date(d.expires).toLocaleDateString()}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => manage('revoke', d.id)}
                  >
                    <X /> {state.signIn ? 'End session' : 'Revoke'}
                  </Button>
                </div>
              ))}
            </div>
          )}
          <div className="end wrap">
            {(state.origin || state.resume) && (
              <Button disabled={busy} variant="outline" onClick={() => manage('disable')}>
                Turn off access
              </Button>
            )}
            {state.signIn ? (
              !state.origin && (
                <Button disabled={busy || !state.available} onClick={() => manage('enable')}>
                  <Mail /> {busy ? 'Connecting…' : 'Enable email sign-in'}
                </Button>
              )
            ) : (
              <Button disabled={busy || !state.available} onClick={() => manage('pair')}>
                <QrCode />
                {busy
                  ? 'Connecting…'
                  : state.origin
                    ? 'New code'
                    : state.fixed
                      ? 'Enable pairing'
                      : 'Start temporary link'}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}

export function PhonePreferences({ email }: { email?: boolean }) {
  const [key, setKey] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const install =
    (/iPhone|iPad/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
    !matchMedia('(display-mode: standalone)').matches
  const supported =
    !install && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
  useEffect(() => {
    if (!supported) return
    void request('phone/notifications')
      .then(async (data) => {
        await navigator.serviceWorker.register('./sw.js')
        const registration = await navigator.serviceWorker.ready
        const sub = await registration.pushManager.getSubscription()
        setEnabled(data.enabled && !!sub && Notification.permission === 'granted')
        setKey(data.key)
      })
      .catch(() => setError('Could not set up notifications. Check your connection.'))
  }, [supported])
  async function toggle() {
    setBusy(true)
    setError('')
    try {
      if (!enabled && (await Notification.requestPermission()) !== 'granted')
        throw Error('Allow notifications for Slopworks in device settings.')
      const registration = await navigator.serviceWorker.ready
      const old = await registration.pushManager.getSubscription()
      if (enabled) {
        await request('phone/notifications', { subscription: null })
        await old?.unsubscribe()
      } else {
        // Re-pairing at a stable address can rotate the server's key.
        const applicationServerKey = Uint8Array.from(
          atob(key.replace(/-/g, '+').replace(/_/g, '/')),
          (c) => c.charCodeAt(0),
        )
        const existing = old?.options.applicationServerKey
        const current = existing && new Uint8Array(existing)
        const reuse =
          current?.length === applicationServerKey.length &&
          current.every((b, i) => b === applicationServerKey[i])
        if (old && !reuse) await old.unsubscribe()
        const sub =
          old && reuse
            ? old
            : await registration.pushManager.subscribe({
                applicationServerKey,
                userVisibleOnly: true,
              })
        await request('phone/notifications', { subscription: sub.toJSON() })
      }
      setEnabled(!enabled)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="phone-alerts">
        <strong className="row">
          <Bell />
          Notifications
        </strong>
        <p>
          Get a notification when a change is ready, your agent replies or a task needs attention.
        </p>
        {install ? (
          <p>
            On iPhone, use Share → Add to Home Screen, then open Slopworks from there to turn on
            alerts.{' '}
            {email ? 'Sign in with your email if asked.' : 'If asked, get a new code from the Mac.'}
          </p>
        ) : supported ? (
          <Button
            variant={enabled ? 'outline' : 'default'}
            disabled={!key || busy}
            onClick={toggle}
          >
            {enabled ? 'Turn off notifications' : 'Enable notifications'}
          </Button>
        ) : (
          <p>This browser does not support web notifications.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      {email && (
        <Button variant="outline" onClick={() => location.assign('/')}>
          Open hosted reviews
        </Button>
      )}
      {email && <p>Signing out also ends your Cloudflare Access session for other apps.</p>}
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await request('phone/signout', {}, AbortSignal.timeout(5000))
            if (!email) location.replace('./')
          } catch (e) {
            setError((e as Error).message)
            setBusy(false)
          } finally {
            if (email) await leaveSite()
          }
        }}
      >
        <LogOut />
        {email ? 'Sign out' : 'Disconnect this phone'}
      </Button>
    </>
  )
}
