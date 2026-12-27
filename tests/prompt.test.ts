import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { ask } from '../runner/prompt.ts'

test('runner questions survive terminal redraws and credentials stay hidden', async (t) => {
  const previous = process.env.TERM
  process.env.TERM = 'xterm-256color'
  t.after(() => {
    if (previous === undefined) delete process.env.TERM
    else process.env.TERM = previous
  })
  const input = Object.assign(new PassThrough(), { isTTY: true })
  const output = new PassThrough()
  let text = ''
  output.on('data', (chunk) => {
    text += chunk.toString()
  })
  const origin = ask('Slopworks HTTPS origin:', false, input, output)
  assert.match(text.split('\x1b[0J').at(-1)!, /Slopworks HTTPS origin:/)
  input.write('https://example.com\r')
  assert.equal(await origin, 'https://example.com')
  for (const field of ['Client secret:', 'One-time code:']) {
    const secret = ask(field, true, input, output)
    assert.ok(text.includes(field + ' (input hidden)'))
    input.write('dummy-credential\r')
    assert.equal(await secret, 'dummy-credential')
    assert.ok(!text.includes('dummy-credential'))
  }
})
