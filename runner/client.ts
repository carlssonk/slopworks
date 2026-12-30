import { setTimeout as sleep } from 'node:timers/promises'
import type { PersonalAgent } from '../src/model.ts'
import {
  askDiscovery,
  subscriptionBuilder,
  pairedNative,
  personalEdits,
  type Packet,
} from '../server/builder.ts'
import { reports, trackRequest } from '../server/meter.ts'

export type Connection = { url: string; secret: string; access?: { id: string; secret: string } }
export type Info = {
  inspect?: boolean
  native?: boolean
  name: string
  agents: PersonalAgent[]
  slots: number
}
export async function post(
  c: Connection,
  step: string,
  body: object,
  retry = 0,
  signal?: AbortSignal,
): Promise<Response> {
  const headers = new Headers({
    Authorization: 'Bearer ' + c.secret,
    'Content-Type': 'application/json',
  })
  if (c.access) {
    headers.set('CF-Access-Client-Id', c.access.id)
    headers.set('CF-Access-Client-Secret', c.access.secret)
  }
  let payload = body
  // Earlier Workers strictly validate presence JSON. Advertise optional
  // capabilities in a header they can ignore during rolling upgrades.
  if ((step === 'connect' || step === 'poll') && 'inspect' in body) {
    const { inspect, ...presence } = body
    if (inspect === true) headers.set('X-Slopworks-Inspect', '1')
    payload = presence
  }
  const response = await fetch(c.url + '/jobs/personal/' + step, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(step === 'workspace' ? 180000 : 15000),
  })
  if (
    response.status === 409 &&
    retry < 4 &&
    (await response.json()).error === 'Review changed. Refresh and retry.'
  ) {
    await sleep(100 * (retry + 1))
    return post(c, step, body, retry + 1, signal)
  }
  if (!response.ok) throw new Error('Runner ' + step + ' failed (' + response.status + ').')
  return response
}

export async function listen(
  c: Connection,
  info: Info,
  signal: AbortSignal,
  build = personalEdits,
  interval = 3000,
  refresh?: () => PersonalAgent[],
) {
  const active = new Map<string, { controller: AbortController; task: Promise<void> }>()
  async function run(id: string, controller: AbortController) {
    const {
      agent,
      packet,
      deadline,
      stage,
    }: { stage?: string; agent: PersonalAgent; packet: Packet; deadline: number } = await (
      await post(c, 'claim', { id, workspaceVersion: info.native ? 1 : undefined })
    ).json()
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadline - Date.now()))
    const usage = { calls: 0 }
    try {
      if (!info.agents.includes(agent)) throw new Error('Missing subscription login.')
      if (packet.workspace) {
        const discovering = stage === 'discover' && info.inspect && agent !== 'Codex Cloud'
        if (!info.native || (!discovering && stage !== 'build' && stage !== 'repair'))
          throw Error('Unexpected repository request.')
        const archive = Buffer.from(await (await post(c, 'workspace', { id })).arrayBuffer())
        if (discovering) {
          const abort = AbortSignal.any([signal, controller.signal])
          const answer = await trackRequest(usage, () =>
            askDiscovery(
              subscriptionBuilder(agent),
              packet.prompt,
              abort,
              archive,
              packet.image,
              packet.effort,
            ),
          )
          abort.throwIfAborted()
          await post(c, 'complete', {
            id,
            edits: { 'verification.json': answer },
            stats: reports(usage),
          })
          return
        }
        const { edits, result } = await trackRequest(usage, () =>
          pairedNative(agent, packet, archive, AbortSignal.any([signal, controller.signal])),
        )
        controller.signal.throwIfAborted()
        signal.throwIfAborted()
        await post(c, 'complete', {
          id,
          edits,
          report: result.report,
          capture: result.capture,
          sceneModule: result.sceneModule,
          proposal: result.proposal,
          stats: reports(usage),
        })
        console.log('Repository changes sent for verification.')
        return
      }
      const visual = packet.editable.length === 1 && packet.editable[0] === 'visual.json'
      const proof = packet.editable.length === 1 && packet.editable[0] === 'verification.json'
      if (stage === 'visual' && !visual) throw Error('Unexpected image review request.')
      console.log(
        (visual
          ? 'Reviewing screenshots with '
          : proof
            ? 'Planning verification with '
            : 'Building with ') +
          agent +
          '…',
      )
      const edits = await trackRequest(usage, () =>
        build(agent, packet, AbortSignal.any([signal, controller.signal])),
      )
      controller.signal.throwIfAborted()
      await post(c, 'complete', { id, edits, stats: reports(usage) })
      console.log(
        visual
          ? 'Visual review sent.'
          : proof
            ? 'Verification plan sent.'
            : 'Edits sent for verification.',
      )
    } catch (error) {
      const message = (error as Error).message
      const reason = /usage limit reached|reached a usage limit/i.test(message)
        ? 'limit'
        : /subscription login/i.test(message)
          ? 'login'
          : controller.signal.aborted || signal.aborted
            ? 'stopped'
            : 'failed'
      console.error(agent + ' job ' + reason + '. Check Activity.')
      await post(c, 'failed', { id, reason, stats: reports(usage) }).catch(() => {})
    } finally {
      clearTimeout(timer)
    }
  }
  let lastRefresh = Date.now(),
    lastContact = Date.now()
  try {
    while (!signal.aborted) {
      try {
        if (refresh && Date.now() - lastRefresh > 60000) {
          info.agents = refresh()
          lastRefresh = Date.now()
        }
        // An idle poll can start a queued Cloudflare container. Allow a cold
        // start while keeping the shorter cancellation checks for active work.
        const poll = AbortSignal.any([signal, AbortSignal.timeout(active.size ? 15000 : 45000)])
        const data: { waiting: string[]; active: string[] } = await (
          await post(c, 'poll', info, 0, poll)
        ).json()
        lastContact = Date.now()
        for (const [id, entry] of active)
          if (!data.active.includes(id) && !data.waiting.includes(id)) entry.controller.abort()
        for (const id of data.waiting) {
          if (active.size >= info.slots || signal.aborted) break
          if (active.has(id)) continue
          const controller = new AbortController()
          const task = run(id, controller)
            .catch(() => console.error('Could not claim job.'))
            .finally(() => active.delete(id))
          active.set(id, { controller, task })
        }
      } catch (error) {
        if (signal.aborted) break
        if (/\(40[13]\)/.test((error as Error).message)) throw error
        if (Date.now() - lastContact > 30000)
          for (const entry of active.values()) entry.controller.abort()
        console.error('Cannot reach Slopworks. Retrying…')
      }
      await sleep(interval, undefined, { signal }).catch(() => {})
    }
  } finally {
    for (const entry of active.values()) entry.controller.abort()
    await Promise.allSettled([...active.values()].map((entry) => entry.task))
  }
}
