import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const remove = args[0] === '--remove'
if (args.length !== (remove ? 1 : 0)) throw Error('Usage: pnpm setup:agents [--remove]')

const skill = resolve(import.meta.dirname, '../skills/slopworks')
const links = [
  ['.local/bin/slopworks', join(import.meta.dirname, 'review-cli.ts')],
  ['.agents/skills/slopworks', skill],
  ['.claude/skills/slopworks', skill],
]
// Check every destination before making changes. Never replace another install.
const plan = links.map(([name, source]) => {
  const path = join(homedir(), name)
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (file && (!file.isSymbolicLink() || resolve(dirname(path), readlinkSync(path)) !== source))
    throw Error('Already in use, leaving unchanged: ' + path)
  return { path, source, exists: !!file }
})
for (const { path, source, exists } of plan) {
  if (remove && exists) unlinkSync(path)
  if (!remove && !exists) {
    mkdirSync(dirname(path), { recursive: true })
    symlinkSync(source, path)
  }
  console.log((remove ? 'Unlinked ' : 'Linked ') + path)
}
if (!remove)
  console.log(
    'Run slopworks push from a connected worktree. If needed, add ~/.local/bin to your PATH.',
  )
