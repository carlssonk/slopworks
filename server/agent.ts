import { killGroup } from './process.ts'
import { spawn } from 'node:child_process'
import {
  constants,
  accessSync,
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { agentNames, agents, type Agent, type Project } from '../src/model.ts'
import { writable } from './repository.ts'
import { terminalEvents, type TerminalTurn } from './terminal-events.ts'

// Both modes return a question, answer or explicit file list. Never interpret
// a model response as a shell command, Git ref, permission change or approval.
const fileList = z.array(z.string().min(1).max(320)).max(100)
const result = z.strictObject({
  kind: z.enum(['change', 'question', 'answer']),
  message: z.string().trim().min(1).max(16000),
  files: fileList,
  deleted: fileList,
  suggestions: z.array(z.string().trim().min(1).max(512)).max(3),
})
const selection = result.extend({
  firstTask: z.string().trim().min(1).max(512),
  selectionReason: z.string().trim().min(1).max(512),
})
// Keep the CLI schema structural. Enforce size limits locally on every result.
function outputSchema(choosing: boolean) {
  return JSON.stringify(
    z.toJSONSchema(choosing ? selection : result, {
      target: 'openapi-3.0',
      override({ jsonSchema }) {
        delete jsonSchema.minLength
        delete jsonSchema.maxLength
        delete jsonSchema.maxItems
      },
    }),
  )
}

export type AgentBinaries = Partial<Record<Agent, string>>
export function findProgram(name: string) {
  const paths = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(homedir(), '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  for (const dir of paths) {
    if (!isAbsolute(dir) || dir.includes('/node_modules/')) continue
    const path = join(dir, name)
    try {
      accessSync(path, constants.X_OK)
      return path
    } catch {
      /* try next directory */
    }
  }
  return undefined
}

export function installedAgents(): AgentBinaries {
  const installed: AgentBinaries = {}
  for (const name of agents) {
    const path = findProgram(name)
    if (path) installed[name] = path
  }
  return installed
}

function environment(agent: Agent) {
  const env: NodeJS.ProcessEnv = { SLOPWORKS_MANAGED: '1' }
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'LANG',
    'TMPDIR',
    'LC_ALL',
    ...(agent === 'codex'
      ? ['CODEX_HOME', 'OPENAI_API_KEY']
      : ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']),
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

export async function invokeAgent(
  agent: Agent,
  binary: string,
  cwd: string,
  prompt: string,
  signal: AbortSignal,
  screenshot?: string,
  terminal?: TerminalTurn,
  choosing = false,
) {
  const schema = outputSchema(choosing)
  const schemaFile = join(dirname(cwd), 'result-schema.json')
  const output = join(dirname(cwd), 'result.json')
  const codex = agent === 'codex'
  const name = agentNames[agent]
  if (terminal?.session) z.uuid().parse(terminal.session)
  const events = terminal && terminalEvents(agent, terminal)
  if (codex) writeFileSync(schemaFile, schema, { mode: 0o600, flag: 'wx' })
  const args = codex
    ? [
        'exec',
        '--sandbox',
        'workspace-write',
        ...(terminal
          ? ['--json', '-c', 'sandbox_workspace_write.network_access=true']
          : [
              '--ignore-user-config',
              '--no-subagents',
              '--skip-git-repo-check',
              '--ephemeral',
              '--web-search',
              'disabled',
            ]),
        '--color',
        'never',
        '--output-schema',
        schemaFile,
        '--output-last-message',
        output,
        ...(terminal?.session ? ['resume', terminal.session] : []),
        ...(screenshot ? ['--image', screenshot] : []),
        '-',
      ]
    : [
        '-p',
        '--output-format',
        terminal ? 'stream-json' : 'json',
        '--json-schema',
        schema,
        ...(terminal
          ? [
              '--verbose',
              '--permission-mode',
              'auto',
              ...(terminal.session ? ['--resume', terminal.session] : []),
            ]
          : [
              '--no-session-persistence',
              '--permission-mode',
              'acceptEdits',
              '--restricted',
              '--strict-mcp-config',
              '--disable-slash-commands',
            ]),
      ]
  signal.throwIfAborted()
  const child = spawn(binary, args, {
    cwd,
    env: environment(agent),
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = '',
    diagnostics = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  function stop() {
    killGroup(child.pid, 'SIGTERM')
    timer = setTimeout(() => killGroup(child.pid), 1500)
    timer.unref()
  }
  signal.addEventListener('abort', stop, { once: true })
  const code = await new Promise<number | null>((resolve) => {
    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      if (events) events.write(data)
      else if (!codex && stdout.length < 1_000_000) stdout += data
    })
    child.stderr.setEncoding('utf8').on('data', (data: string) => {
      diagnostics = (diagnostics + data).slice(-4096)
    })
    child.once('error', () => resolve(null))
    child.once('close', resolve)
    child.stdin.on('error', () => {}).end(prompt)
  }).finally(() => {
    signal.removeEventListener('abort', stop)
    clearTimeout(timer)
    // Do not leave a shell or a development server running after the turn.
    killGroup(child.pid)
  })
  signal.throwIfAborted()
  const stream = events?.finish()
  if (code !== 0) {
    const reason = /usage limit|rate limit|quota exceeded/i.test(diagnostics + stdout)
      ? 'Check the account’s usage limit.'
      : 'Check that the CLI is up to date and signed in on the Mac.'
    throw Error(name + ' could not finish. ' + reason)
  }
  try {
    let value: unknown
    if (codex) {
      const file = lstatSync(output)
      if (!file.isFile() || file.nlink !== 1 || file.size > 64000) throw Error()
      value = JSON.parse(readFileSync(output, 'utf8'))
    } else if (stream) value = stream.result
    else {
      value = z
        .object({ is_error: z.literal(false).optional(), structured_output: z.unknown() })
        .parse(JSON.parse(stdout)).structured_output
    }
    const parsed = choosing ? selection.parse(value) : undefined
    const { kind, message, files, deleted, suggestions } = parsed ?? result.parse(value)
    const choice = parsed ? { goal: parsed.firstTask, reason: parsed.selectionReason } : undefined
    const changed = files.length + deleted.length > 0
    if ((kind === 'change') !== changed) throw Error()
    const session = stream?.session
    return kind === 'change'
      ? ({ kind, message, session, files, deleted, suggestions, choice } as const)
      : ({ kind, message, session } as const)
  } catch {
    throw Error(name + ' returned an incomplete result. Try again with a more specific request.')
  }
}

export function readEdits(
  repo: Project,
  root: string,
  turn: Pick<z.infer<typeof result>, 'files' | 'deleted'>,
) {
  const edits = new Map<string, Buffer | null>()
  let total = 0
  for (const file of [...turn.files, ...turn.deleted]) {
    if (!writable(repo, file) || edits.has(file) || edits.size >= 100)
      throw Error('The agent named an invalid or duplicate path.')
    const path = join(root, file)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (turn.deleted.includes(file) && !stat) {
      edits.set(file, null)
      continue
    }
    if (
      !stat?.isFile() ||
      stat.nlink !== 1 ||
      realpathSync(path) !== path ||
      turn.deleted.includes(file)
    )
      throw Error('Expected a regular file in the task folder: ' + file)
    total += stat.size
    if (total > 16_000_000) throw Error('The change is too large. Try a smaller request.')
    edits.set(file, readFileSync(path))
  }
  return edits
}
