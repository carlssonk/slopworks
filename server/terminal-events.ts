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

const sessionId = z.uuid().optional().catch(undefined)
const codex = z.discriminatedUnion('type', [
  z.object({ type: z.literal('thread.started'), thread_id: sessionId }),
  z.object({
    type: z.literal('item.started'),
    item: z.object({ type: z.string() }).optional().catch(undefined),
  }),
  z.object({ type: z.literal('item.completed') }),
])
const tool = z.object({ type: z.literal('tool_use'), name: z.string() })
const claude = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('result'),
    session_id: sessionId,
    is_error: z.boolean().optional(),
    structured_output: z.unknown().optional(),
  }),
  z.object({ type: z.literal('assistant'), message: z.object({ content: z.array(z.unknown()) }) }),
  z.object({ type: z.literal('user') }),
])

export type TerminalTurn = {
  session?: string
  progress: (activity: string) => void
}

export function terminalEvents(agent: Agent, turn: TerminalTurn) {
  let partial: string | undefined = ''
  let session = turn.session
  let result: unknown
  function line(text: string) {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return
    }
    const event = (agent === 'codex' ? codex : claude).safeParse(value).data
    switch (event?.type) {
      case undefined:
        return
      case 'thread.started':
        session ??= event.thread_id
        return
      case 'item.started':
        return turn.progress(activity.get(event.item?.type ?? '') ?? 'Working')
      case 'item.completed':
      case 'user':
        return turn.progress('Working')
      case 'result':
        session ??= event.session_id
        if (!event.is_error) result = event.structured_output
        return
      case 'assistant':
        for (const entry of event.message.content) {
          const item = tool.safeParse(entry).data
          if (item) turn.progress(activity.get(item.name) ?? 'Using a tool')
        }
    }
  }
  return {
    write(chunk: string) {
      // A single event can contain an entire build log. Skip oversized lines
      // without losing the next result, even across arbitrary stream chunks.
      const parts = chunk.split('\n')
      for (const [index, part] of parts.entries()) {
        if (partial !== undefined)
          partial = partial.length + part.length > 1_000_000 ? undefined : partial + part
        if (index === parts.length - 1) break
        if (partial) line(partial)
        partial = ''
      }
    },
    finish() {
      if (partial) line(partial)
      return { result, session }
    },
  }
}
