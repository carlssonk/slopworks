import { checkedChanges, reviewable, shareable, writable, type Changes } from './repository.ts'
import { execFileSync, spawn } from 'node:child_process'
import {
  closeSync,
  openSync,
  statfsSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { configure, discover, inspectFiles, inventory, validatedProfile } from './profile.ts'
import type { Project, Run } from '../src/model.ts'

const gitOptions = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
const snapshotFiles = 5000
function command(
  cwd: string,
  args: string[],
  input?: string,
  extra: NodeJS.ProcessEnv = {},
  maxBuffer = 16000000,
) {
  try {
    return execFileSync('git', [...gitOptions, ...args], {
      cwd,
      input,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extra },
      timeout: 15000,
      maxBuffer,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOBUFS' && args[1] === '--batch')
      throw Error(
        'Source files exceed the local scan limit of 18 MB. Choose project files manually.',
      )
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
  const { base } = clean(path)
  const entries = tree(path, base)
  const excerpts = Object.fromEntries(
    inspectFiles(entries, chosen).map((f) => [f, blob(path, base, f).toString().slice(0, 32000)]),
  )
  return discover(path, base, entries, excerpts, undefined, chosen)
}
export function connect(input: string, settings?: unknown, base?: string): Project {
  return configure(inspect(input), crypto.randomUUID(), settings, base)
}
export function validateProject(project: Project, base: string) {
  const { path, name, entry, editable, visible, runner, guidance, instructions, repository } =
    project
  const entries = tree(path, base)
  const { files, guides } = inventory(entries)
  validatedProfile(
    {
      name,
      entry,
      editable,
      visible,
      runner,
      guidance,
      instructions,
      repository,
      contextFiles: project.contextFiles,
      agentChecks: project.agentChecks,
      shareRuntime: project.shareRuntime,
      wildcard: project.wildcard,
    },
    files,
    guides,
  )
  return entries
}

// Count duplicate blobs once per exported path. Discovery checks the temporary
// volume before spending a call, then each export checks its actual destination.
export function checkSnapshotCapacity(entries: { size: number }[], root = tmpdir()) {
  if (entries.length > snapshotFiles) throw Error('Runner snapshot exceeds 5,000 files.')
  const { bavail, bsize } = statfsSync(root, { bigint: true })
  const bytes = entries.reduce((sum, { size }) => sum + BigInt(size), 0n)
  if (bytes > bavail * bsize)
    throw Error(
      'Not enough free disk space for the verification snapshot. Free space on the temporary volume and retry.',
    )
}
export function guidance(p: Project, sha: string) {
  return Object.fromEntries(
    (p.guidance ?? []).map((f) => [f, blob(p.path, sha, f).toString().slice(0, 8000)]),
  )
}

export function sources(p: Project, sha: string) {
  const files = Object.fromEntries(p.editable.map((f) => [f, blob(p.path, sha, f).toString()]))
  if (JSON.stringify(files).length > 90000)
    throw new Error('Editable sources exceed the 90,000 character limit.')
  return files
}

function modes(path: string, sha: string) {
  return new Map(
    command(path, ['ls-tree', '-rz', sha])
      .toString()
      .split('\0')
      .filter(Boolean)
      .map((row) => {
        const i = row.indexOf('\t')
        return [row.slice(i + 1), row.slice(0, 6)]
      }),
  )
}
function textBlob(path: string, sha: string, file: string) {
  const data = blob(path, sha, file)
  if (data.includes(0)) throw new Error('Binary change cannot be reviewed: ' + file)
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
}

// Check the complete delta against the pinned base, including edits inherited
// from redirects. Repeat after restoring the bundle in the publisher.
export function validateChanges(p: Project, run: Run, sha: string) {
  const entries = command(p.path, ['diff', '--raw', '--no-renames', '-z', run.base, sha])
    .toString()
    .split('\0')
  if (entries.length < 3 || entries.length % 2 !== 1 || entries.length > 201)
    throw new Error('Empty or invalid candidate.')
  if (!!run.repository !== !!p.repository) throw new Error('The review permissions have changed.')
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [old, after, , , status] = entries[i].split(' ')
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
    if (!allowed) throw new Error('Candidate changes unauthorized paths or file modes.')
    if (run.repository || run.native) {
      if (status !== 'A') textBlob(p.path, run.base, path)
      if (status !== 'D') textBlob(p.path, sha, path)
    }
  }
}

// A private Git index allows candidate commits without checking out or staging user files.
export function propose(p: Project, run: Run, start: string, updates: Changes) {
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
    const files = modes(p.path, start)
    if (run.repository || run.native) checkedChanges(p, updates, run.native)
    for (const [file, content] of Object.entries(updates)) {
      if (
        !run.repository &&
        !run.native &&
        (!p.editable.includes(file) || !content?.trim() || content.length > 200000)
      )
        throw new Error('Invalid edit for ' + file)
      const mode = files.get(file)
      if (
        run.visualRepair &&
        (!mode ||
          content === null ||
          /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(file))
      )
        throw new Error('Visual repair cannot add or delete files or change dependencies.')
      if (content === null) {
        if (!mode) throw new Error('Cannot remove a missing file: ' + file)
        stage(['update-index', '-z', '--index-info'], '0 ' + '0'.repeat(40) + '\t' + file + '\0')
        continue
      }
      const oid = stage(['hash-object', '-w', '--stdin'], content)
      stage(['update-index', '--add', '--cacheinfo', mode ?? '100644', oid, file])
    }
    const tree = stage(['write-tree'])
    if ([run.base, start].some((ref) => tree === git(p.path, 'rev-parse', ref + '^{tree}')))
      throw new Error('No new changes were produced.')
    const sha = stage(['commit-tree', tree, '-p', run.base, '-m', run.goal])
    validateChanges(p, run, sha)
    run.refNamespace = 'refs/slopworks/'
    stage(['update-ref', run.refNamespace + run.id, sha])
    return sha
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function reviewHead(p: Project, run: Run) {
  if (run.status !== 'review' || !run.candidate || !run.checks?.length)
    throw new Error('This change is not awaiting approval.')
  const { base, branch } = clean(p.path)
  if (branch !== run.branch || (base !== run.base && base !== run.candidate))
    throw new Error('The branch has changed. Open Approve again to check for updates.')
  if (
    git(p.path, 'rev-parse', run.candidate + '^') !== run.base ||
    git(p.path, 'rev-parse', (run.refNamespace ?? 'refs/frame/') + run.id) !== run.candidate
  )
    throw new Error('The reviewed candidate no longer matches.')
  return { base, candidate: run.candidate }
}

export function approve(p: Project, run: Run) {
  const { base, candidate } = reviewHead(p, run)
  if (base === candidate) return
  git(p.path, '-c', 'merge.autoStash=false', 'merge', '--ff-only', candidate)
  if (git(p.path, 'rev-parse', 'HEAD') !== run.candidate)
    throw new Error('Verify the resulting branch before continuing.')
}

// Export only pinned blobs. Never run checkout filters or copy untracked files.
export async function snapshot(
  p: Project,
  sha: string,
  root: string,
  signal: AbortSignal,
  forBuilder: boolean | 'scene' = false,
) {
  signal.throwIfAborted()
  const entries = command(p.path, ['ls-tree', '-rlz', sha]).toString().split('\0').filter(Boolean)
  if (entries.length > snapshotFiles) throw new Error('Runner snapshot exceeds 5,000 files.')
  const files = entries
    .filter((row) => !forBuilder || shareable(row.slice(row.indexOf('\t') + 1)))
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
    forBuilder === true &&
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

// Replay only the reviewed edits. The new tree starts at the latest branch tip,
// so unrelated files (including deletions) always come from the new base.
export function reapply(p: Project, prior: Run, base: string, allowEmpty = false) {
  const sha = prior.candidate
  if (
    !sha ||
    !prior.checks?.length ||
    git(p.path, 'rev-parse', (prior.refNamespace ?? 'refs/frame/') + prior.id) !== sha ||
    git(p.path, 'show', '-s', '--format=%P', sha) !== prior.base ||
    git(
      p.path,
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--text',
      '--no-renames',
      prior.base,
      sha,
    ) !== prior.diff
  )
    throw new Error('The previous review no longer matches its saved commit.')
  const paths = command(p.path, ['diff', '--name-only', '--no-renames', '-z', prior.base, sha])
    .toString()
    .split('\0')
    .filter(Boolean)
  validateChanges(p, prior, sha)
  const edits: Changes = Object.create(null)
  const beforeTree = modes(p.path, prior.base),
    afterTree = modes(p.path, sha),
    currentTree = modes(p.path, base)
  for (const path of paths) {
    const conflict = () =>
      new Error(
        'Could not combine changes in ' +
          path +
          '. Your branch and the original review are unchanged.',
      )
    if (!beforeTree.has(path)) {
      const content = textBlob(p.path, sha, path)
      if (!currentTree.has(path)) edits[path] = content
      else if (
        currentTree.get(path) !== afterTree.get(path) ||
        textBlob(p.path, base, path) !== content
      )
        throw conflict()
      continue
    }
    if (!afterTree.has(path)) {
      if (!currentTree.has(path)) continue
      if (
        currentTree.get(path) !== beforeTree.get(path) ||
        !blob(p.path, prior.base, path).equals(blob(p.path, base, path))
      )
        throw conflict()
      edits[path] = null
      continue
    }
    if (beforeTree.get(path) !== currentTree.get(path)) throw conflict()
    const before = blob(p.path, prior.base, path)
    const after = blob(p.path, sha, path)
    const current = blob(p.path, base, path)
    if (current.equals(after)) continue
    let content = after
    if (!current.equals(before)) {
      const dir = mkdtempSync(join(tmpdir(), 'slopworks-merge-'))
      try {
        const files = [current, before, after].map((data, index) => {
          const file = join(dir, String(index))
          writeFileSync(file, data)
          return file
        })
        // merge-file does not run repository merge drivers or use a checkout.
        content = command(p.path, ['merge-file', '-p', ...files])
      } catch {
        throw new Error(
          'Could not combine changes in ' +
            path +
            '. Your branch and the original review are unchanged.',
        )
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
    if (!content.equals(current))
      edits[path] = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content)
  }
  if (!allowEmpty && !Object.keys(edits).length)
    throw new Error('The branch already contains these edits. No new changes to review.')
  return { ...edits }
}

// Use the pinned Git objects, never the working tree. Callers pass paths from
// the filtered inventory, which excludes symlinks, submodules and control bytes.
export function sourceBatch(path: string, sha: string, paths: string[]) {
  if (!paths.length) return new Map<string, string>()
  if (!/^[a-f0-9]{40}$/.test(sha) || paths.some((f) => /[\r\n\0]/.test(f)))
    throw Error('Invalid source selection.')
  const data = command(
    path,
    ['cat-file', '--batch'],
    paths.map((f) => sha + ':' + f + '\n').join(''),
    {},
    18_000_000,
  )
  let offset = 0
  const files = new Map<string, string>()
  for (const file of paths) {
    const end = data.indexOf(10, offset)
    const header = data.toString('ascii', offset, end).match(/^[a-f0-9]+ blob (\d+)$/)
    if (!header) throw Error('Missing source file. Inspect the project again.')
    const size = Number(header[1])
    const content = data.subarray(end + 1, end + 1 + size)
    offset = end + size + 2
    if (!content.includes(0)) files.set(file, content.toString())
  }
  return files
}
