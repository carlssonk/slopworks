import { checkedChanges, shareable, writable, type Changes } from './repository.ts'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { configure, discover, inspectFiles, inventory, validatedProfile } from './profile.ts'
import type { Project, Run } from '../src/model.ts'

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
function tree(path: string, sha: string) {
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
  return discover(path, base, entries, excerpts)
}
export function connect(input: string, settings?: unknown, base?: string): Project {
  return configure(inspect(input), crypto.randomUUID(), settings, base)
}
export function validateProject(project: Project, base: string) {
  const { path, name, entry, editable, visible, runner, guidance, instructions, repository } =
    project
  const { files, guides } = inventory(tree(path, base))
  validatedProfile(
    { name, entry, editable, visible, runner, guidance, instructions, repository },
    files,
    guides,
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

// For repository builds Atlas gets bounded excerpts from the filtered tree.
// Only Mika receives a runnable archive, and only on a workspace task.
export function studioSources(p: Project, sha: string) {
  if (!p.repository) return sources(p, sha)
  const { files } = inventory(tree(p.path, sha))
  const allowed = files.filter((f) => writable(p, f))
  const paths = [p.entry, ...allowed.filter((f) => f !== p.entry)]
    .filter((f) => allowed.includes(f))
    .slice(0, 12)
  if (!paths.length) throw Error('Missing permitted source context for the lead.')
  return Object.fromEntries(
    paths.map((f) => [
      f,
      blob(p.path, sha, f)
        .toString()
        .slice(0, Math.floor(60000 / paths.length)),
    ]),
  )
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
    const allowed = run.repository
      ? writable(p, path) &&
        (modified ||
          (status === 'A' && after === '100644') ||
          (status === 'D' && path !== p.entry && ['100644', '100755'].includes(before)))
      : p.editable.includes(path) && modified
    if (!allowed) throw new Error('Candidate changes unauthorized paths or file modes.')
    if (run.repository) {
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
    if (run.repository) checkedChanges(p, updates)
    for (const [file, content] of Object.entries(updates)) {
      if (
        !run.repository &&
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

export function approve(p: Project, run: Run) {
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
  if (base === run.candidate) return
  git(p.path, '-c', 'merge.autoStash=false', 'merge', '--ff-only', run.candidate)
  if (git(p.path, 'rev-parse', 'HEAD') !== run.candidate)
    throw new Error('Verify the resulting branch before continuing.')
}

// Export blobs directly. Avoid hooks, checkout filters, symlinks and untracked files.
export function snapshot(p: Project, sha: string, root: string, forBuilder = false) {
  const entries = command(p.path, ['ls-tree', '-rz', sha]).toString().split('\0').filter(Boolean)
  if (entries.length > 5000) throw new Error('Runner snapshot exceeds 5,000 files.')
  const files = entries
    .filter((row) => !forBuilder || shareable(row.slice(row.indexOf('\t') + 1)))
    .map((entry) => {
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

// Replay only the reviewed edits. The new tree starts at the latest branch tip,
// so unrelated files (including deletions) always come from the new base.
export function reapply(p: Project, prior: Run, base: string) {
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
  if (!Object.keys(edits).length)
    throw new Error('The branch already contains these edits. No new changes to review.')
  return { ...edits }
}
