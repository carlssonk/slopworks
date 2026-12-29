import { hostname, homedir } from 'node:os'
import { join } from 'node:path'
import { ask } from './prompt.ts'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { detectAgents } from '../server/subscriptions.ts'
import { listen, post, type Connection } from './client.ts'

const folder = join(homedir(), '.config', 'slopworks')
const path = join(folder, 'runner.json')
async function main() {
  const command = process.argv[2] ?? 'status'
  const agents = detectAgents()
  console.log('Subscription logins · ' + (agents.join(', ') || 'None detected'))
  if (command === 'status') {
    console.log(existsSync(path) ? 'Paired · pnpm runner start' : 'Unpaired · pnpm runner connect')
    return
  }
  if (!['connect', 'start'].includes(command))
    throw new Error('Use pnpm runner status, connect or start.')
  const slots = Number(process.env.SLOPWORKS_SLOTS ?? 3)
  if (![1, 2, 3].includes(slots)) throw new Error('Choose 1–3 slots with SLOPWORKS_SLOTS.')
  const info = {
    agents,
    slots,
    native: true,
    inspect: true,
    name: (process.env.SLOPWORKS_NAME || hostname()).slice(0, 64),
  }
  let connection: Connection
  if (command === 'connect') {
    if (!agents.length)
      throw new Error('Sign into Codex with ChatGPT or Claude Code with a subscription first.')
    if (existsSync(path))
      throw new Error(
        'Already paired. Revoke the old runner in Agents and remove ' +
          path +
          ' before reconnecting.',
      )
    const url = new URL(await ask('Slopworks HTTPS origin:'))
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error('Enter only the HTTPS origin of your own Worker.')
    const id = process.env.ACCESS_CLIENT_ID || (await ask('Access service token client ID:'))
    const secret =
      process.env.ACCESS_CLIENT_SECRET || (await ask('Access service token client secret:', true))
    const code = await ask('One-time code from Agents → Pair runner:', true)
    const pending = { url: url.origin, access: { id, secret }, secret: code }
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const response = await (await post(pending, 'connect', info)).json()
    connection = { ...pending, secret: response.secret }
    writeFileSync(path, JSON.stringify(connection), { mode: 0o600, flag: 'wx' })
    console.log('Paired. Select your agent in Slopworks. Restart with pnpm runner start.')
  } else {
    if (!existsSync(path)) throw new Error('Use pnpm runner connect first.')
    connection = JSON.parse(readFileSync(path, 'utf8'))
  }
  const controller = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort())
  console.log('Listening for work · ' + info.name + ' · ' + slots + ' slot(s)')
  await listen(connection, info, controller.signal, undefined, 3000, detectAgents)
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
