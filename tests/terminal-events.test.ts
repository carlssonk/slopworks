import test from 'node:test'
import assert from 'node:assert/strict'
import { terminalEvents } from '../server/terminal-events.ts'

test('terminal progress drops oversized records, split events and unexpected tool output safely', () => {
  const events: string[] = []
  const codex = terminalEvents('codex', { progress: (value) => events.push(value) })
  const id = crypto.randomUUID()
  codex.write('not json\nnull\n{"type":"thread.started","thread_id":"--last"}\n')
  codex.write('{"type":"thread.star')
  codex.write('ted","thread_id":"' + id + '"}\n')
  codex.write('x'.repeat(1_000_001))
  codex.write('{"type":"item.started","item":{"type":"file_change"}}\n')
  codex.write('{"type":"item.started","item":{"type":"command_execution","command":"private"}}\n')
  codex.write('{"type":"item.completed","item":{"type":"reasoning","text":"private"}}')
  assert.deepEqual(codex.finish(), { session: id, result: undefined })
  assert.deepEqual(events, ['Running a command', 'Working'])

  const claude = terminalEvents('claude', { progress: (value) => events.push(value) })
  claude.write('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit"}]}}\n')
  claude.write('{"type":"result","session_id":"../bad","structured_output":{"kind":"answer"}}')
  assert.deepEqual(claude.finish(), { session: undefined, result: { kind: 'answer' } })
  assert.equal(events.at(-1), 'Editing files')
})

test('unknown, malformed and other-provider events cannot change a resumed turn', () => {
  const session = crypto.randomUUID()
  const seen: string[] = []
  const events = terminalEvents('claude', { session, progress: (value) => seen.push(value) })
  for (const event of [
    { type: 'item.started', item: { type: 'command_execution' } },
    {
      type: 'assistant',
      message: {
        content: [null, { type: 'tool_use', name: 123 }, { type: 'tool_use', name: 'Read' }],
      },
    },
    {
      type: 'result',
      session_id: crypto.randomUUID(),
      is_error: true,
      structured_output: { kind: 'change' },
    },
  ])
    events.write(JSON.stringify(event) + '\n')
  assert.deepEqual(events.finish(), { session, result: undefined })
  assert.deepEqual(seen, ['Reading files'])
})
