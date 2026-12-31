import { z } from 'zod'
import type { Agent } from '../src/model.ts'

// Extract only the native session ID, final structured result and coarse
// activity. Tool arguments, output, reasoning and credentials stay off the feed.
const activity = new Map([
  ['command_execution', 'Running a command'],
  ['Bash', 'Running a command'],
  ['file_change', 'Editing files'],
  ['Edit', 'Editing files'],
  ['Write', 'Editing files'],
  ['web_search', 'Searching the web'],
  ['WebSearch', 'Searching the web'],
  ['WebFetch', 'Reading a web page'],
  ['Read', 'Reading files'],
  ['Grep', 'Searching files'],
  ['Glob', 'Searching files'],
  ['mcp_tool_call', 'Using a connected tool'],
  ['collab_tool_call', 'Working with another agent'],
  ['Agent', 'Working with another agent'],
])

export type TerminalTurn = {
  session?: string
  progress: (activity: string) => void
}

export function terminalEvents(agent: Agent, turn: TerminalTurn) {
  let partial = ''
  let oversized = false
  let session = turn.session
  let result: unknown
  function line(text: string) {
    let event
    try {
      event = JSON.parse(text)
    } catch {
      return
    }
    if (!event || typeof event !== 'object') return
    if (agent === 'codex') {
      if (event.type === 'thread.started' && !session)
        session = z.uuid().safeParse(event.thread_id).data
      if (event.type === 'item.started') turn.progress(activity.get(event.item?.type) ?? 'Working')
      else if (event.type === 'item.completed') turn.progress('Working')
    } else if (event.type === 'result') {
      if (!session) session = z.uuid().safeParse(event.session_id).data
      if (!event.is_error) result = event.structured_output
    } else if (event.type === 'assistant' && Array.isArray(event.message?.content)) {
      for (const item of event.message.content) {
        if (item?.type === 'tool_use') turn.progress(activity.get(item.name) ?? 'Using a tool')
      }
    } else if (event.type === 'user') turn.progress('Working')
  }
  return {
    write(chunk: string) {
      // A single event can contain an entire build log. Skip oversized lines
      // without losing the next result, even across arbitrary stream chunks.
      const lines = chunk.split('\n')
      for (const [i, part] of lines.entries()) {
        if (partial.length + part.length > 1_000_000) oversized = true
        if (!oversized) partial += part
        if (i < lines.length - 1) {
          if (!oversized) line(partial)
          partial = ''
          oversized = false
        }
      }
    },
    finish() {
      if (partial && !oversized) line(partial)
      return { result, session }
    },
  }
}
