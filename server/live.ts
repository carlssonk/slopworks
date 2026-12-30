import { AsyncLocalStorage } from 'node:async_hooks'
import { StringDecoder } from 'node:string_decoder'
import type { LiveEntry } from '../src/LiveOutput.tsx'

// What a local CLI is doing right now. It is kept in memory only, and left out
// of the saved state, because messages and commands can contain private data.
// Command output and file contents are not kept at all.
const keep = 200
const longest = 2000
const longestLine = 1024 * 1024
type Log = { entries: LiveEntry[]; dropped: number }
const current = new AsyncLocalStorage<(entry: LiveEntry) => void>()

export class Live {
  private logs = new Map<string, Log>()
  async watch<T>(key: string, work: () => Promise<T>) {
    const log: Log = { entries: [], dropped: 0 }
    this.logs.set(key, log)
    try {
      return await current.run((entry) => {
        log.entries.push(entry)
        if (log.entries.length > keep) log.dropped += log.entries.splice(0, 1).length
      }, work)
    } finally {
      if (this.logs.get(key) === log) this.logs.delete(key)
    }
  }
  // Entries after the first `after`. `next` is what to ask for next time.
  read(key: string, after: number) {
    const log = this.logs.get(key)
    if (!log) return { entries: [], next: 0 }
    const next = log.dropped + log.entries.length
    return { entries: log.entries.slice(Math.max(0, after - log.dropped)), next }
  }
}

type Item = Record<string, unknown>
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown) => (Array.isArray(value) ? (value as Item[]) : [])

function claudeEntries(event: Item): LiveEntry[] {
  // A subagent's steps belong to the tool call that started it.
  if (event.type !== 'assistant' || event.parent_tool_use_id) return []
  return list((event.message as Item | undefined)?.content).flatMap((part): LiveEntry[] => {
    if (part.type === 'text') return [{ kind: 'text', text: text(part.text) }]
    if (part.type !== 'tool_use' || part.name === 'StructuredOutput') return []
    const input = (part.input ?? {}) as Item
    const name = text(part.name)
    if (name === 'Bash') return [{ kind: 'command', text: text(input.command) }]
    const path = text(input.file_path) || text(input.notebook_path)
    if (path) return [{ kind: name === 'Read' ? 'read' : 'edit', text: path }]
    const detail = [input.pattern, input.query, input.url, input.description]
      .map(text)
      .find(Boolean)
    return [{ kind: 'tool', text: detail ? name + ' · ' + detail : name }]
  })
}

// Codex runs every command through a login shell and reports it quoted for that
// shell, sometimes in several pieces with different quotes.
function shellCommand(command: string) {
  const script = command.replace(/^\S*sh -l?c /, '')
  if (script === command) return command
  return script.replace(
    /'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g,
    (_, single?: string, double?: string, escaped?: string) =>
      single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped ?? '',
  )
}

function codexEntries(event: Item): LiveEntry[] {
  const item = (event.item ?? {}) as Item
  if (event.type === 'item.started' && item.type === 'command_execution')
    return [{ kind: 'command', text: shellCommand(text(item.command)) }]
  if (event.type !== 'item.completed') return []
  if (item.type === 'agent_message') return [{ kind: 'text', text: text(item.text) }]
  if (item.type === 'file_change')
    return list(item.changes).map((change) => ({ kind: 'edit', text: text(change.path) }))
  if (item.type === 'web_search') return [{ kind: 'tool', text: 'Search · ' + text(item.query) }]
  if (item.type === 'mcp_tool_call')
    return [{ kind: 'tool', text: [item.server, item.tool].map(text).filter(Boolean).join(' · ') }]
  return []
}

// Read a CLI's JSON lines as they arrive. Returns nothing when nobody watches.
export function follow(claude: boolean, workspace: string, structured: boolean) {
  const add = current.getStore()
  if (!add) return
  const decoder = new StringDecoder('utf8')
  // macOS reports the temporary folder under /private as well.
  const roots = ['/private' + workspace + '/', workspace + '/']
  let line = ''
  let skip = false
  return (chunk: Buffer) => {
    const parts = decoder.write(chunk).split('\n')
    for (const [i, part] of parts.entries()) {
      // A tool result can hold a whole image. Such a line is never shown.
      if (!skip) line += part
      if (line.length > longestLine) {
        skip = true
        line = ''
      }
      if (i === parts.length - 1) break
      const complete = line
      line = ''
      if (skip) {
        skip = false
        continue
      }
      try {
        const event = JSON.parse(complete) as Item
        for (const entry of claude ? claudeEntries(event) : codexEntries(event)) {
          const value = roots.reduce((all, root) => all.replaceAll(root, ''), entry.text)
          // The structured answer is shown by whoever asked for it.
          if (!value || (structured && entry.kind === 'text' && value.startsWith('{'))) continue
          add({
            kind: entry.kind,
            text: value.length > longest ? value.slice(0, longest) + '…' : value,
          })
        }
      } catch {
        /* Not an event. */
      }
    }
  }
}
