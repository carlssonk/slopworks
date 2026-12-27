import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import type { PersonalAgent } from '../src/model.ts'

// Probe with exactly the same environment as the builder. In particular, do
// not inherit provider keys, third-party gateways or Slopworks credentials.
export function cliEnv(agent: PersonalAgent) {
  const { PATH, HOME, TMPDIR, CODEX_HOME, CLAUDE_CONFIG_DIR } = process.env
  return agent === 'Claude Code'
    ? { PATH, HOME, USER: process.env.USER, TMPDIR, CLAUDE_CONFIG_DIR }
    : { PATH, HOME, TMPDIR, CODEX_HOME }
}

export function signedIn(agent: PersonalAgent) {
  const claude = agent === 'Claude Code'
  const probe = spawnSync(
    claude ? 'claude' : 'codex',
    claude ? ['--setting-sources', '', 'auth', 'status', '--json'] : ['login', 'status'],
    { cwd: tmpdir(), env: cliEnv(agent), encoding: 'utf8', timeout: 8000, maxBuffer: 16384 },
  )
  if (probe.status !== 0) return false
  if (!claude) return /Logged in using ChatGPT/i.test(probe.stdout + probe.stderr)
  try {
    const status = JSON.parse(probe.stdout)
    return (
      status.loggedIn === true && status.authMethod === 'claude.ai' && !!status.subscriptionType
    )
  } catch {
    return false
  }
}

export function detectAgents(): PersonalAgent[] {
  const agents: PersonalAgent[] = []
  if (signedIn('Codex')) {
    agents.push('Codex')
    if (process.env.SLOPWORKS_CODEX_ENV) agents.push('Codex Cloud')
  }
  if (signedIn('Claude Code')) agents.push('Claude Code')
  return agents
}
