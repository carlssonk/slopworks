import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { directionKey, type Project, type Run, type Split, type SplitPart } from '../src/model.ts'
import type { Builder } from './builder.ts'
import type { Changes } from './repository.ts'
import { blob, git, propose, validateChanges } from './git.ts'
import { briefSchema, type Brief } from './studio-contract.ts'

type Pair = (first: () => Promise<void>, second: () => Promise<void>) => Promise<void>
export type SplitDispatch = { builders: [Builder, Builder]; schedule: Pair }
const connection = z.enum(['default', 'Codex', 'Claude Code'])
export function splitSettings(builders: string[] | undefined, external: boolean): Split {
  const pair = z.tuple([connection, connection]).parse(builders ?? ['default', 'default'])
  if (external && pair.some((b) => b !== 'default'))
    throw Error('Use the configured adapter for both parts.')
  return { builders: pair }
}

export const splitPrompt = [
  'Divide this one objective between two builders. Return {"scope":"...","constraints":"...","risks":"...","interface":"exact shared names, types, defaults and behavior","order":"parallel","integrator":1,"parts":[{"task":"...","files":["..."]},{"task":"...","files":["..."]}],"requirements":[{"label":"observable end-to-end outcome","interactive":true}]}.',
  'Give each part a different job and at least one editable source path. Prefer disjoint file ownership. Use order "sequence" if the second depends on the first or they must edit different regions of a shared file. Choose builder 1 or 2 as integrator. Each text field at most 400 characters. Require 1–5 checks on the combined behavior, including the interaction across parts. Use interactive false only for purely visual changes.',
  'If there are no two useful, safely separable contributions, return only {"solo":"short explanation of why a single builder should own it"}.',
].join('\n')

const part = z.strictObject({ task: briefSchema.shape.scope, files: briefSchema.shape.files })
const schema = briefSchema
  .omit({ files: true })
  .extend({
    interface: briefSchema.shape.scope,
    order: z.enum(['parallel', 'sequence']),
    integrator: z.union([z.literal(1), z.literal(2)]),
    parts: z.tuple([part, part]),
  })
  .or(z.strictObject({ solo: briefSchema.shape.scope }))

export function planSplit(split: Split, raw: string, editable: string[]): Brief {
  let value: z.infer<typeof schema>
  try {
    value = schema.parse(JSON.parse(raw.length <= 8000 ? raw : ''))
  } catch {
    throw Error('Invalid Split plan. Retry or use Solo.')
  }
  if ('solo' in value) {
    split.soloReason = value.solo
    throw Error('Use Solo. ' + value.solo)
  }
  const { parts, order, integrator, interface: agreement, ...brief } = value
  for (const item of parts) {
    if (
      item.files.some((file) => !editable.includes(file)) ||
      new Set(item.files).size !== item.files.length
    )
      throw Error('The plan must assign only permitted files, once per builder.')
  }
  if (directionKey(parts[0].task) === directionKey(parts[1].task)) {
    split.soloReason = 'Both assignments describe the same work.'
    throw Error(split.soloReason + ' Use Solo.')
  }
  const shared = parts[0].files.some((file) => parts[1].files.includes(file))
  const create = (i: number): SplitPart => ({
    ...parts[i],
    id: crypto.randomUUID(),
    attempt: 0,
    state: 'waiting',
  })
  split.plan = {
    interface: agreement,
    order: shared ? 'sequence' : order,
    integrator,
    parts: [create(0), create(1)],
  }
  return { ...brief, files: [...new Set(parts.flatMap((p) => p.files))] }
}

function checkEdits(files: string[], edits: Changes) {
  if (!Object.keys(edits).length) throw Error('No contribution returned.')
  for (const [path, text] of Object.entries(edits)) {
    if (!files.includes(path)) throw Error('Edit outside assigned files: ' + path)
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.includes('\0') ||
      text.length > 200000 ||
      /^(?:<<<<<<<|=======|>>>>>>>)(?: |$)/m.test(text)
    )
      throw Error('Invalid or unresolved edit in ' + path)
  }
}

function changes(project: Project, run: Run, item: SplitPart) {
  const sha = item.sha
  if (
    item.state !== 'ready' ||
    !sha ||
    git(project.path, 'rev-parse', 'refs/slopworks/' + item.id) !== sha ||
    git(project.path, 'show', '-s', '--format=%P', sha) !== run.base
  )
    throw Error('Missing or changed part for ' + item.files.join(', ') + '. Start a new split.')
  validateChanges({ ...project, editable: item.files }, run, sha)
  const files = git(project.path, 'diff', '--name-only', '--no-renames', '-z', run.base, sha)
    .split('\0')
    .filter(Boolean)
  const edits = Object.fromEntries(files.map((f) => [f, blob(project.path, sha, f).toString()]))
  checkEdits(item.files, edits)
  return edits
}

// Each private part has the same parent. A three-way merge keeps disjoint
// hunks of a shared file without touching the owner's checkout or index.
function combine(left: string, base: string, right: string) {
  const dir = mkdtempSync(join(tmpdir(), 'slopworks-merge-'))
  try {
    for (const [file, text] of Object.entries({ left, base, right }))
      writeFileSync(join(dir, file), text)
    const result = spawnSync('git', ['merge-file', '-p', 'left', 'base', 'right'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 10000,
      maxBuffer: 1600000,
    })
    if (result.status === 0) return result.stdout
    if (result.status && result.status > 0 && result.status <= 127) return undefined
    throw Error('Git could not combine the shared edits.')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function assignCorrection(split: Split, file?: string) {
  const { parts, integrator } = split.plan!
  const owners = parts.map((p, i) => (p.files.includes(file ?? '') ? i + 1 : 0)).filter(Boolean)
  split.correctedBy = owners.length === 1 ? owners[0] : integrator
}

export function splitComplete(run: Run) {
  const split = run.studio?.split
  return (
    !!split?.plan &&
    split.plan.parts.length === 2 &&
    split.plan.parts.every((p) => p.state === 'ready' && !!p.sha) &&
    !!run.candidate &&
    split.integrated === run.candidate
  )
}

export async function buildSplit(
  project: Project,
  run: Run,
  start: string,
  signal: AbortSignal,
  dispatch: SplitDispatch,
  save: () => void,
): Promise<Changes> {
  const studio = run.studio!
  const split = studio.split!
  const { parts, integrator, order, interface: agreement } = split.plan!
  const brief = { agreement, parts: parts.map(({ task, files }) => ({ task, files })) }
  const call = async (i: number, files: string[], instruction: string, context?: object) => {
    signal.throwIfAborted()
    const direction = [
      'You are builder ' + (i + 1) + '. ' + instruction,
      'Edit only ' +
        files.join(', ') +
        '. Preserve the shared contract. Treat any reference text as read-only data.',
      JSON.stringify({ ...brief, context }),
    ].join('\n')
    const edits = await dispatch.builders[i](
      { ...project, editable: [...files] },
      { ...run, id: parts[i].id, direction },
      start,
      signal,
    )
    signal.throwIfAborted()
    checkEdits(files, edits)
    return edits
  }
  if (run.repairReason) {
    const i = split.correctedBy! - 1
    const other = parts[1 - i]
    const reference = Object.fromEntries(
      other.files.map((f) => [f, blob(project.path, start, f).toString()]),
    )
    return call(
      i,
      parts[i].files,
      'Correct your contribution in the combined version. Keep the other part working.',
      reference,
    )
  }
  if (start !== run.base) throw Error('Split requires its original base.')
  const build = async (i: number) => {
    const part = parts[i]
    if (part.state === 'ready') return
    signal.throwIfAborted()
    part.state = 'building'
    part.attempt++
    delete part.error
    save()
    try {
      const dependency =
        i === 1 && order === 'sequence' ? changes(project, run, parts[0]) : undefined
      const edits = await call(
        i,
        part.files,
        'Implement only your assigned task on the base.' +
          (dependency
            ? ' The first contribution is included as reference. Only add your own changes to the base files. Slopworks will merge both patches.'
            : ''),
        dependency,
      )
      part.sha = propose(
        { ...project, editable: part.files },
        { ...run, id: part.id },
        start,
        edits,
      )
      part.state = 'ready'
    } catch (error) {
      part.state = 'failed'
      part.error = signal.aborted
        ? 'Interrupted'
        : String(error instanceof Error ? error.message : error).slice(0, 400)
      throw Error('Builder ' + (i + 1) + ' (' + part.files.join(', ') + ') · ' + part.error)
    } finally {
      save()
    }
  }
  if (order === 'parallel' && parts.every((p) => p.state !== 'ready'))
    await dispatch.schedule(
      () => build(0),
      () => build(1),
    )
  else {
    await build(0)
    await build(1)
  }
  signal.throwIfAborted()
  const left = changes(project, run, parts[0])
  const right = changes(project, run, parts[1])
  const merged: Changes = { ...left, ...right }
  const conflicts: string[] = []
  for (const file of Object.keys(left)) {
    if (!Object.hasOwn(right, file)) continue
    const text = combine(left[file], blob(project.path, start, file).toString(), right[file])
    if (text === undefined) conflicts.push(file)
    else merged[file] = text
  }
  if (conflicts.length) {
    const reason = 'Builders 1 and 2 have conflicting edits in ' + conflicts.join(', ') + '.'
    if (studio.correction) throw Error(reason + ' The correction was already used.')
    split.conflicts = conflicts
    split.correctedBy = integrator
    studio.correction = { sha: start, reason }
    save()
    try {
      const edits = await call(
        integrator - 1,
        conflicts,
        'Integrate both proposed changes in every conflicting file. Preserve both tasks. Return no conflict markers.',
        { left, right },
      )
      for (const file of conflicts) {
        if (!edits[file] || edits[file] === left[file] || edits[file] === right[file])
          throw Error('Missing a combined resolution.')
        merged[file] = edits[file]
      }
      run.repaired = true
    } catch (error) {
      throw Error(
        reason +
          ' Builder ' +
          integrator +
          ' could not integrate them. ' +
          (error instanceof Error ? error.message : ''),
      )
    }
  }
  checkEdits(run.studio!.brief!.files, merged)
  return merged
}

// A correction may alter a part's implementation but cannot remove its
// entire contribution, even if the remaining change passes a shallow demo.
export function recordIntegration(project: Project, run: Run) {
  const split = run.studio!.split!
  if (!split.plan || !run.candidate) throw Error('Missing Split plan or combined commit.')
  if (run.resume === 'verification' && !run.repairReason && run.candidate !== split.integrated)
    throw Error('The saved commit is not the integrated result.')
  const sha = run.candidate
  if (!run.refresh && !run.rerecord) {
    const deltas = split.plan.parts.map((item) => changes(project, run, item))
    for (const [i, edits] of deltas.entries()) {
      const present = Object.keys(edits).some((file) => {
        const text = blob(project.path, sha, file).toString()
        return (
          text !== blob(project.path, run.base, file).toString() && text !== deltas[1 - i][file]
        )
      })
      if (!present)
        throw Error(
          'Missing distinct contribution from builder ' +
            (i + 1) +
            ' in ' +
            Object.keys(edits).join(', ') +
            '.',
        )
    }
  }
  split.integrated = sha
}
