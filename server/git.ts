import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import type { Contract, Project, Run } from '../src/model.ts'

const pathRule = z
  .string()
  .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.\/-]*$/)
  .refine((p) => p.split('/').every((part) => part.length && !part.startsWith('.')))
const arg = z
  .string()
  .max(512)
  .regex(/^[^\0]*$/)
const argv = z.array(arg).min(1).max(32)
const selector = z.string().trim().min(1).max(150)
const role = z.enum(['host', 'guest']).optional()
const steps = z
  .array(
    z.union([
      z.strictObject({ role, click: selector }),
      z.strictObject({ role, fill: selector, value: arg }),
      z.strictObject({ role, press: selector }),
      z.strictObject({ role, visible: selector }),
      z.strictObject({ role, text: selector }),
    ]),
  )
  .min(1)
  .max(32)
const hooks = { setup: argv.optional(), check: argv.optional() }
const runner = z.discriminatedUnion('kind', [
  z.strictObject({ ...hooks, kind: z.literal('cli'), command: argv }),
  z.strictObject({ ...hooks, kind: z.literal('browser'), steps }),
  z.strictObject({
    ...hooks,
    kind: z.literal('game'),
    seed: z.number().int().nonnegative(),
    steps,
  }),
])
const contract = z
  .object({
    name: z.string().trim().min(1).max(64),
    entry: pathRule,
    editable: z.array(pathRule).min(1).max(12),
    visible: z.array(selector).max(12).default([]),
    runner: runner.optional(),
  })
  .strict()
  .refine(
    (p) => p.runner || p.editable.every((file) => /\.(css|html)$/.test(file)),
    'Static sites only allow HTML and CSS edits.',
  )
  .refine(
    (p) => p.runner?.kind === 'cli' || (p.entry.endsWith('.html') && p.visible.length),
    'Browser projects need an HTML entry and visible elements.',
  )
  .refine(
    (p) => p.runner?.kind !== 'browser' || p.runner.steps.every((step) => !step.role),
    'Roles require a game runner.',
  )
  .refine(
    ({ runner: r }) =>
      r?.kind !== 'game' ||
      (r.steps.every((step) => step.role) &&
        ['host', 'guest'].every((role) =>
          r.steps.some((step) => step.role === role && ('text' in step || 'visible' in step)),
        )),
    'Game steps need a role and an assertion for each player.',
  )

function command(
  cwd: string,
  args: string[],
  input?: string,
  extra: NodeJS.ProcessEnv = {},
  maxBuffer = 16000000,
) {
  try {
    return execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
      {
        cwd,
        input,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra },
        timeout: 15000,
        maxBuffer,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    )
  } catch (e) {
    const detail = (e as { stderr?: Buffer }).stderr?.toString().trim()
    throw new Error(detail || 'Git operation failed. Check the repository and local permissions.')
  }
}
export function git(cwd: string, ...args: string[]) {
  return command(cwd, args).toString().trim()
}
export function clean(path: string) {
  if (realpathSync(path) !== path) throw new Error('The project path has changed.')
  const branch = git(path, 'symbolic-ref', '--short', 'HEAD')
  if (git(path, 'status', '--porcelain', '--untracked-files=normal'))
    throw new Error('Uncommitted files found. Commit or stash your changes before continuing.')
  if (git(path, 'rev-parse', '--show-toplevel') !== path)
    throw new Error('Choose the root of a Git repository.')
  for (const op of [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'BISECT_LOG',
  ]) {
    if (inProgress(path, op)) throw new Error('Finish the active Git operation first.')
  }
  return { branch, base: git(path, 'rev-parse', 'HEAD') }
}
function inProgress(path: string, op: string) {
  const file = git(path, 'rev-parse', '--git-path', op)
  return existsSync(isAbsolute(file) ? file : join(path, file))
}
export function blob(path: string, sha: string, file: string) {
  return command(path, ['cat-file', 'blob', sha + ':' + file])
}
export function getContract(path: string, sha: string): Contract {
  const configPath = git(path, 'ls-tree', sha, '--', '.slopworks/project.yaml')
    ? '.slopworks/project.yaml'
    : git(path, 'ls-tree', sha, '--', '.frame/project.yaml')
      ? '.frame/project.yaml'
      : undefined
  if (!configPath) throw new Error('Commit .slopworks/project.yaml before connecting the project.')
  const config = contract.parse(parse(blob(path, sha, configPath).toString()))
  for (const file of [config.entry, ...config.editable]) {
    if (!/^100(644|755) blob /.test(git(path, 'ls-tree', sha, '--', file)))
      throw new Error('Expected regular file ' + file)
  }
  return { ...config, configPath }
}
export function connect(input: string): Project {
  if (!isAbsolute(input)) throw new Error('Enter an absolute path.')
  const path = realpathSync(input)
  const { base } = clean(path)
  return { id: crypto.randomUUID(), path, ...getContract(path, base) }
}

export function sources(p: Project, sha: string) {
  const files = Object.fromEntries(p.editable.map((f) => [f, blob(p.path, sha, f).toString()]))
  if (JSON.stringify(files).length > 90000)
    throw new Error('Editable sources exceed the 90,000 character limit.')
  return files
}

// A private Git index allows candidate commits without checking out or staging user files.
export function propose(p: Project, run: Run, start: string, updates: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-index-'))
  try {
    const env = {
      GIT_INDEX_FILE: join(dir, 'index'),
      GIT_AUTHOR_NAME: 'Slopworks',
      GIT_AUTHOR_EMAIL: 'local@slopworks.invalid',
      GIT_COMMITTER_NAME: 'Slopworks',
      GIT_COMMITTER_EMAIL: 'local@slopworks.invalid',
    }
    const stage = (args: string[], input?: string) =>
      command(p.path, args, input, env).toString().trim()
    stage(['read-tree', start])
    for (const [file, content] of Object.entries(updates)) {
      if (!p.editable.includes(file) || !content.trim() || content.length > 200000)
        throw new Error('Invalid edit for ' + file)
      const oid = stage(['hash-object', '-w', '--stdin'], content)
      const mode = git(p.path, 'ls-tree', run.base, '--', file).slice(0, 6)
      stage(['update-index', '--cacheinfo', mode, oid, file])
    }
    const tree = stage(['write-tree'])
    if ([run.base, start].some((ref) => tree === git(p.path, 'rev-parse', ref + '^{tree}')))
      throw new Error('No new changes were produced.')
    const sha = stage(['commit-tree', tree, '-p', run.base, '-m', run.goal])
    run.refNamespace = 'refs/slopworks/'
    stage(['update-ref', run.refNamespace + run.id, sha])
    return sha
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function approve(p: Project, run: Run) {
  if (run.status !== 'review' || !run.candidate || !run.checks?.length)
    throw new Error('This change is not awaiting approval.')
  const { base, branch } = clean(p.path)
  if (branch !== run.branch || base !== run.base)
    throw new Error('The branch has changed. Start a new objective against the current revision.')
  if (
    git(p.path, 'rev-parse', run.candidate + '^') !== base ||
    git(p.path, 'rev-parse', (run.refNamespace ?? 'refs/frame/') + run.id) !== run.candidate
  )
    throw new Error('The reviewed candidate no longer matches.')
  git(p.path, '-c', 'merge.autoStash=false', 'merge', '--ff-only', run.candidate)
  if (git(p.path, 'rev-parse', 'HEAD') !== run.candidate)
    throw new Error('Verify the resulting branch before continuing.')
}

// Export blobs directly. Avoid hooks, checkout filters, symlinks and untracked files.
export function snapshot(p: Project, sha: string, root: string) {
  const entries = command(p.path, ['ls-tree', '-rz', sha]).toString().split('\0').filter(Boolean)
  if (entries.length > 5000) throw new Error('Runner snapshot exceeds 5,000 files.')
  const files = entries.map((entry) => {
    const [meta, ...parts] = entry.split('\t')
    const [mode, type, oid] = meta.split(' ')
    const file = parts.join('\t')
    if (
      type !== 'blob' ||
      !['100644', '100755'].includes(mode) ||
      file.split('/').some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')
    )
      throw new Error('Runner snapshots require regular files: ' + file)
    return { file, mode, oid }
  })
  const data = command(
    p.path,
    ['cat-file', '--batch'],
    files.map((f) => f.oid + '\n').join(''),
    {},
    128 * 1024 * 1024,
  )
  let offset = 0
  for (const { file, mode, oid } of files) {
    const end = data.indexOf(10, offset)
    const [id, type, size] = data.toString('utf8', offset, end).split(' ')
    if (id !== oid || type !== 'blob') throw new Error('Could not export ' + file)
    offset = end + 1
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data.subarray(offset, offset + Number(size)), {
      flag: 'wx',
      mode: mode === '100755' ? 0o700 : 0o600,
    })
    offset += Number(size) + 1
  }
}
