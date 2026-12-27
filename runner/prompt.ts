import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

export async function ask(
  prompt: string,
  hidden = false,
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
) {
  if (!input.isTTY) throw new Error('Run connect in a terminal.')
  // Readline redraws the whole line. Only print a label separately when
  // readline's output is muted to keep a secret off the terminal.
  const sink = hidden
    ? new Writable({
        write(_chunk, _encoding, done) {
          done()
        },
      })
    : output
  const rl = createInterface({ input, output: sink, terminal: true })
  try {
    if (hidden) output.write(prompt + ' (input hidden) ')
    return (await rl.question(hidden ? '' : prompt + ' ')).trim()
  } finally {
    rl.close()
    if (hidden) output.write('\n')
  }
}
