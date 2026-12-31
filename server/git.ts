import { reviewable, shareable, writable } from './repository.ts'
import { isUtf8 } from 'node:buffer'
import { execFileSync, spawn } from 'node:child_process'
import {
  closeSync,
  mkdtempSync,
  rmSync,
  openSync,
  statfsSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { configure, discover, inspectFiles, inventory, validatedProfile } from './profile.ts'
import type { Project, Run } from '../src/model.ts'

const gitOptions = [
  '--no-replace-objects',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
]
const snapshotFiles = 5000
const bufferLimit = 16000000
function command(cwd: string, args: string[], input?: string | Buffer, env?: NodeJS.ProcessEnv) {
  try {
    return execFileSync('git', [...gitOptions, ...args], {
      cwd,
      env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
      timeout: 15000,
      maxBuffer: bufferLimit,
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  } catch (e) {
    const detail = (e as { stderr?: Buffer }).stderr?.toString().trim()
    throw new Error(detail || 'Git operation failed. Check the repository and local permissions.')
  }
}
export function git(cwd: string, ...args: string[]) {
  return command(cwd, args).toString().trim()
}

// Give a trusted task history at the pinned base, with its own refs and index.
// Borrow Git objects only. Never copy remotes, hooks, checkout filters or the
// user's working files. An alternate gives read access to repository history.
export function taskGit(repo: Project, base: string, cwd: string) {
  const objects = realpathSync(
    git(repo.path, 'rev-parse', '--path-format=absolute', '--git-path', 'objects'),
  )
  if (/[\r\n]/.test(objects)) throw Error('Unsupported Git object path.')
  git(cwd, 'init', '--template=', '-b', 'slopworks')
  git(cwd, 'config', '--local', 'core.hooksPath', '/dev/null')
  writeFileSync(join(cwd, '.git/objects/info/alternates'), objects + '\n', { flag: 'wx' })
  git(cwd, 'update-ref', 'HEAD', base)
  git(cwd, 'read-tree', base)
  const skipped = command(cwd, ['ls-files', '-z'])
    .toString()
    .split('\0')
    .filter((name) => name && !shareable(name))
  if (skipped.length)
    command(cwd, ['update-index', '--skip-worktree', '-z', '--stdin'], skipped.join('\0') + '\0')
}
export function clean(path: string) {
  if (realpathSync(path) !== path) throw new Error('The project path has changed.')
  const branch = git(path, 'symbolic-ref', 'HEAD').replace(/^refs\/heads\//, '')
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
export function tree(path: string, sha: string) {
  return command(path, ['ls-tree', '-rlz', sha])
    .toString()
    .split('\0')
    .flatMap((row) => {
      const [meta, file] = row.split('\t')
      if (!/^100(644|755) blob /.test(meta) || row.split('\t').length !== 2) return []
      return [{ path: file, size: Number(meta.trim().split(/\s+/).at(-1)) }]
    })
}
export function inspect(input: string, chosen?: string) {
  if (!isAbsolute(input)) throw new Error('Enter an absolute path.')
  const path = realpathSync(input)
  const { base, branch } = clean(path)
  const entries = tree(path, base)
  const excerpts = Object.fromEntries(
    inspectFiles(entries, chosen).map((f) => [f, blob(path, base, f).toString().slice(0, 32000)]),
  )
  return { ...discover(path, base, entries, excerpts, undefined, chosen), releaseBranch: branch }
}
export function connect(input: string, settings?: unknown, base?: string): Project {
  const scan = inspect(input)
  const project = configure(scan, crypto.randomUUID(), settings, base)
  project.releaseBranch = scan.releaseBranch
  return project
}
export function validateProject(project: Project, base: string) {
  const { path, name, entry, editable, visible, runner, repository } = project
  const entries = tree(path, base)
  const { files } = inventory(entries)
  validatedProfile(
    {
      name,
      entry,
      editable,
      visible,
      runner,
      repository,
    },
    files,
  )
  return entries
}

// Count duplicate blobs once per exported path. Each export checks its destination volume.
export function checkSnapshotCapacity(entries: { size: number }[], root = tmpdir()) {
  if (entries.length > snapshotFiles) throw Error('Runner snapshot exceeds 5,000 files.')
  const { bavail, bsize } = statfsSync(root, { bigint: true })
  const bytes = entries.reduce((sum, { size }) => sum + BigInt(size), 0n)
  if (bytes > bavail * bsize)
    throw Error(
      'Not enough free disk space for the verification snapshot. Free space on the temporary volume and retry.',
    )
}
// The same blobs recur across commits. Ask Git once for their sizes and read
// bounded batches instead of starting a process for each version of each file.
function validateTextBlobs(path: string, files: Map<string, string>) {
  const ids = [...files.keys()]
  const sizes = command(path, ['cat-file', '--batch-check=%(objectsize)'], ids.join('\n') + '\n')
    .toString()
    .trim()
    .split('\n')
    .map(Number)
  for (let start = 0; start < ids.length;) {
    let end = start,
      bytes = 0
    while (end < ids.length) {
      const size = sizes[end]
      if (!Number.isSafeInteger(size) || size < 0 || size + 64 > bufferLimit)
        throw Error('Missing or oversized Git object: ' + files.get(ids[end]))
      if (bytes + size + 64 > bufferLimit) break
      bytes += size + 64
      end++
    }
    const data = command(path, ['cat-file', '--batch'], ids.slice(start, end).join('\n') + '\n')
    let offset = 0
    for (; start < end; start++) {
      const id = ids[start],
        size = sizes[start]
      const header = Buffer.from(id + ' blob ' + size + '\n')
      const from = offset + header.length
      if (!data.subarray(offset, from).equals(header) || data[from + size] !== 10)
        throw Error('Unexpected Git object: ' + files.get(id))
      const body = data.subarray(from, from + size)
      if (body.includes(0) || !isUtf8(body))
        throw Error('Binary or non-UTF-8 change cannot be reviewed: ' + files.get(id))
      offset = from + size + 1
    }
    if (offset !== data.length) throw Error('Unexpected end of Git object batch.')
  }
}

function validateChanges(p: Project, run: Run, sha: string, files: Map<string, string>) {
  const raw = command(p.path, [
    'diff',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=none',
    '-z',
    run.base,
    sha,
  ])
  if (!isUtf8(raw)) throw Error('Review filenames must be UTF-8.')
  const entries = raw.toString().split('\0')
  if (entries.length < 3 || entries.length % 2 !== 1 || entries.length > 201)
    throw new Error('Choose a change with 1 to 100 modified files.')
  if (!!run.repository !== !!p.repository) throw new Error('The review permissions have changed.')
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [old, after, oldId, newId, status] = entries[i].split(' ')
    const before = old.slice(1),
      path = entries[i + 1]
    const modified = status === 'M' && before === after && ['100644', '100755'].includes(before)
    const allowed =
      run.repository || run.native
        ? (run.native ? reviewable(path) : writable(p, path)) &&
          (modified ||
            (status === 'A' && after === '100644') ||
            (status === 'D' && path !== p.entry && ['100644', '100755'].includes(before)))
        : p.editable.includes(path) && modified
    if (!allowed) throw new Error('Path or file mode outside the release scope: ' + path)
    if (status !== 'A') files.set(oldId, path)
    if (status !== 'D') files.set(newId, path)
  }
}

export function reviewHead(p: Project, run: Run) {
  if (run.status !== 'review' || !run.candidate || !run.checks?.length)
    throw new Error('This change is not awaiting approval.')
  const { base, branch } = clean(p.path)
  if (branch !== run.branch || (base !== run.base && base !== run.candidate))
    throw new Error('The branch has changed. Open Approve again to check for updates.')
  if (
    (run.imported
      ? git(p.path, 'merge-base', run.base, run.candidate) !== run.base
      : git(p.path, 'show', '-s', '--format=%P', run.candidate) !== run.base) ||
    git(p.path, 'rev-parse', (run.refNamespace ?? 'refs/frame/') + run.id) !== run.candidate
  )
    throw new Error('The reviewed candidate no longer matches.')
  return { base, candidate: run.candidate }
}

export function approve(p: Project, run: Run) {
  const { base, candidate } = reviewHead(p, run)
  validateRelease(p, run)
  if (base === candidate) return
  git(
    p.path,
    '-c',
    'merge.autoStash=false',
    'merge',
    '--ff-only',
    '--no-overwrite-ignore',
    candidate,
  )
  if (git(p.path, 'rev-parse', 'HEAD') !== run.candidate)
    throw new Error('Verify the resulting branch before continuing.')
}

// Export only pinned blobs. Never run checkout filters or copy untracked files.
export async function snapshot(
  p: Project,
  sha: string,
  root: string,
  signal: AbortSignal,
  hostedArchive: boolean | 'terminal' = false,
) {
  signal.throwIfAborted()
  const entries = command(p.path, ['ls-tree', '-rlz', sha]).toString().split('\0').filter(Boolean)
  if (entries.length > snapshotFiles) throw new Error('Runner snapshot exceeds 5,000 files.')
  const files = entries
    .filter((row) => !hostedArchive || shareable(row.slice(row.indexOf('\t') + 1)))
    .map((entry) => {
      const tab = entry.indexOf('\t')
      const [mode, type, oid, length] = entry.slice(0, tab).split(/\s+/)
      const size = Number(length)
      const file = entry.slice(tab + 1)
      if (
        tab < 0 ||
        type !== 'blob' ||
        !Number.isSafeInteger(size) ||
        size < 0 ||
        !['100644', '100755'].includes(mode) ||
        file.split('/').some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')
      )
        throw new Error('Runner snapshots require regular files: ' + file)
      return { file, mode, oid, size, header: Buffer.from(oid + ' blob ' + size + '\n') }
    })
  // Hosted workspace uploads have their own uncompressed archive limit.
  if (
    hostedArchive === true &&
    files.reduce((total, f) => total + f.header.length + f.size + 1, 0) > 128 * 1024 * 1024
  )
    throw Error('Hosted workspace export exceeds 128 MiB.')
  checkSnapshotCapacity(files, root)
  if (!files.length) return

  const child = spawn('git', [...gitOptions, 'cat-file', '--batch'], {
    cwd: p.path,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    signal,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let failure: Error | undefined
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', (error) => {
      failure = error
    })
    child.stdin.once('error', (error) => {
      failure = error
    })
    child.once('close', resolve)
  })

  // Git's headers and separators may span chunks. Read by exact byte count,
  // never by matching delimiters inside binary file contents.
  const chunks = child.stdout[Symbol.asyncIterator]()
  let chunk: Buffer = Buffer.alloc(0)
  async function consume(length: number, target: Buffer | number) {
    for (let offset = 0; offset < length;) {
      signal.throwIfAborted()
      if (!chunk.length) {
        const next = await chunks.next()
        if (next.done) throw Error('Git ended before the snapshot was complete.')
        chunk = next.value
      }
      const n = Math.min(chunk.length, length - offset)
      const part = chunk.subarray(0, n)
      if (typeof target === 'number') writeFileSync(target, part)
      else if (!part.equals(target.subarray(offset, offset + n)))
        throw Error('Unexpected Git snapshot data.')
      offset += n
      chunk = chunk.subarray(n)
    }
  }

  try {
    child.stdin.end(files.map((f) => f.oid + '\n').join(''))
    const newline = Buffer.from('\n')
    for (const { file, mode, size, header } of files) {
      await consume(header.length, header)
      const path = join(root, file)
      mkdirSync(dirname(path), { recursive: true })
      const fd = openSync(path, 'wx', mode === '100755' ? 0o700 : 0o600)
      try {
        await consume(size, fd)
      } finally {
        closeSync(fd)
      }
      await consume(1, newline)
    }
    if (chunk.length || !(await chunks.next()).done || (await closed) !== 0 || failure)
      throw Error('Git failed to export the snapshot.')
  } finally {
    child.stdout.destroy()
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
    signal.throwIfAborted()
  }
}

export function localPin(p: Project, source?: string) {
  if (realpathSync(p.path) !== p.path || git(p.path, 'rev-parse', '--show-toplevel') !== p.path)
    throw Error('The project path has changed.')
  const branch = p.releaseBranch
  if (!branch)
    throw Error('Open project settings on the release branch and save once to confirm the target.')
  const base = git(
    p.path,
    'rev-parse',
    '--verify',
    '--end-of-options',
    'refs/heads/' + branch + '^{commit}',
  )
  if (!source) return { base, branch }
  const name = /^[0-9a-f]{40}$/.test(source) ? source : 'refs/heads/' + source
  let candidate: string
  try {
    candidate = git(p.path, 'rev-parse', '--verify', '--end-of-options', name + '^{commit}')
    if (name === source && candidate !== source) throw Error('Expected a commit.')
  } catch {
    throw Error('Unknown local branch or commit. Fetch remote changes and use the full commit ID.')
  }
  return { base, branch, candidate, title: git(p.path, 'show', '-s', '--format=%s', candidate) }
}
export function localBranches(p: Project) {
  const { base, branch } = localPin(p)
  return {
    base,
    branch,
    branches: git(
      p.path,
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:strip=2)',
      'refs/heads/',
    )
      .split('\n')
      .filter((name) => name && name !== branch),
  }
}
export function diff(path: string, base: string, candidate: string) {
  // Keep the last line's whitespace and ignore display preferences that
  // would otherwise change or colorize the saved patch.
  const value = command(path, [
    'diff',
    '--no-color',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--no-ext-diff',
    '--no-textconv',
    '--text',
    '--no-renames',
    base,
    candidate,
  ])
    .toString()
    .replace(/\n$/, '')
  if (!value || value.length > 400000)
    throw Error('Empty or oversized diff. Submit a smaller change.')
  return value
}
// Publishing the original tip also publishes every intermediate commit.
// Check each delta, including edits that disappeared from the final diff.
export function validateRelease(p: Project, run: Run) {
  const tip = run.candidate!
  if (!/^[a-f0-9]{40}$/.test(tip) || !/^[a-f0-9]{40}$/.test(run.base))
    throw Error('Invalid revision.')
  if (git(p.path, 'merge-base', run.base, tip) !== run.base || tip === run.base)
    throw Error('Rebase the change onto ' + run.branch + ' before importing.')
  const files = new Map<string, string>()
  if (run.imported) {
    const chain = git(
      p.path,
      'rev-list',
      '--reverse',
      '--parents',
      '--max-count=101',
      run.base + '..' + tip,
    ).split('\n')
    if (chain.length > 100) throw Error('Submit at most 100 commits per review.')
    let base = run.base
    for (const row of chain) {
      const [sha, parent, merge] = row.split(' ')
      if (parent !== base || merge)
        throw Error('Submit linear history. Rebase or squash merge commits first.')
      if (sha !== tip || base !== run.base) validateChanges(p, { ...run, base }, sha, files)
      base = sha
    }
    if (base !== tip || (run.commitCount !== undefined && run.commitCount !== chain.length))
      throw Error('Incomplete Git history.')
    run.commitCount = chain.length
  }
  validateChanges(p, run, tip, files)
  validateTextBlobs(p.path, files)
  const actual = diff(p.path, run.base, tip)
  if (
    run.diff !== undefined &&
    actual !== run.diff &&
    (run.imported || actual.trimEnd() !== run.diff)
  )
    throw Error('The saved diff no longer matches this commit.')
  return actual
}
export function pinCandidate(p: Project, run: Run) {
  validateProject(p, run.base)
  run.diff = validateRelease(p, run)
  run.refNamespace = 'refs/slopworks/'
  git(p.path, 'update-ref', run.refNamespace + run.id, run.candidate!)
}

// Turn selected snapshot files into a single child commit. The user’s working
// tree, index, branches, hooks and checkout filters are never used to stage it.
export function commitSnapshot(
  p: Project,
  base: string,
  title: string,
  author: string,
  edits: Map<string, Buffer | null>,
) {
  const root = mkdtempSync(join(tmpdir(), 'slopworks-index-'))
  try {
    const env = {
      GIT_INDEX_FILE: join(root, 'index'),
      GIT_AUTHOR_NAME: author,
      GIT_COMMITTER_NAME: author,
      GIT_AUTHOR_EMAIL: 'agent@slopworks.local',
      GIT_COMMITTER_EMAIL: 'agent@slopworks.local',
    }
    const run = (args: string[], input?: string | Buffer) =>
      command(p.path, args, input, env).toString().trim()
    const modes = new Map(
      command(p.path, ['ls-tree', '-rz', base])
        .toString()
        .split('\0')
        .map((row) => [row.slice(row.indexOf('\t') + 1), row.slice(0, 6)]),
    )
    const rows: string[] = []
    for (const [file, content] of edits) {
      const mode = modes.get(file)
      if (
        !writable(p, file) ||
        (mode && !['100644', '100755'].includes(mode)) ||
        (!p.repository && (!p.editable.includes(file) || !mode || !content)) ||
        (!content && (!mode || file === p.entry))
      )
        throw Error('Outside the project’s editing scope: ' + file)
      if (content && (content.includes(0) || !isUtf8(content)))
        throw Error('Expected a UTF-8 text file: ' + file)
      const id = content
        ? run(['hash-object', '-w', '--no-filters', '--stdin'], content)
        : '0'.repeat(40)
      rows.push((content ? (mode ?? '100644') : '0') + ' ' + id + '\t' + file + '\0')
    }
    run(['read-tree', base])
    run(['update-index', '-z', '--index-info'], rows.join(''))
    const tree = run(['write-tree'])
    if (tree === run(['rev-parse', base + '^{tree}'])) throw Error('The agent returned no changes.')
    return run(['commit-tree', tree, '-p', base, '-m', title])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
