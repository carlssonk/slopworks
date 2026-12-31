import { shareable } from './repository.ts'
import { contract, pathRule } from './contract.ts'
import type { Contract, Inspection, Project, Runner } from '../src/model.ts'

export type Entry = { path: string; size: number }
const code =
  /\.(html|css|scss|less|[cm]?[jt]sx?|vue|svelte|py|rb|sh|go|rs|java|cpp|c|h|php|lua|swift|kt|sql|md|json|toml|ya?ml)$/i
const privateFile =
  /(^|\/)(?:secrets?|credentials?|private[-_]key|service[-_]account)(?:[_.\/-]|$)/i

export function inventory(entries: Entry[], chosen?: string) {
  const sources = entries.filter(
    ({ path, size }) =>
      size <= 200000 &&
      pathRule.safeParse(path).success &&
      code.test(path) &&
      shareable(path) &&
      !privateFile.test(path) &&
      !/(^|\/)(node_modules|vendor|coverage|dist|build)\//.test(path) &&
      !/(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|.*\.min\.js)$/.test(path),
  )
  const files = sources
    .map((f) => f.path)
    .filter((f) => !/(^|\/)(AGENTS|CLAUDE)\.md$/i.test(f))
    .sort()
  const selected = chosen && files.includes(chosen) ? chosen : undefined
  const html = selected
    ? selected.endsWith('.html')
      ? selected
      : undefined
    : (files.find((f) => f === 'index.html') ??
      files.find((f) => f.endsWith('/index.html')) ??
      files.find((f) => f.endsWith('.html')))
  return { files, html, selected }
}

export function inspectFiles(entries: Entry[], chosen?: string) {
  const { html, files, selected } = inventory(entries, chosen)
  return [
    ...[
      'package.json',
      selected ?? html ?? files.find((f) => /\.(?:[cm]?js|py|ts|sh|rb)$/.test(f)),
    ].filter((f): f is string => !!f && files.includes(f)),
  ]
}

export type Scan = Inspection & { excerpts: Record<string, string> }
export function discover(
  path: string,
  base: string,
  entries: Entry[],
  excerpts: Record<string, string>,
  github?: Project['github'],
  chosen?: string,
): Scan {
  const { files, html, selected } = inventory(entries, chosen)
  if (!files.length) throw new Error('No supported source files found in this commit.')
  const source = excerpts[html ?? ''] ?? ''
  const title = source
    .match(/<title[^>]*>\s*([^<]+)/i)?.[1]
    ?.split(/\s+[—|–]\s+/)[0]
    .trim()
  let pkg
  try {
    pkg = JSON.parse(excerpts['package.json'] ?? '{}')
  } catch {
    /* Optional metadata */
  }
  const bin = typeof pkg?.bin === 'string' ? pkg.bin : Object.values(pkg?.bin ?? {})[0]
  const entry =
    selected ??
    html ??
    [bin, pkg?.main, 'cli.js', 'main.py', 'main.js', 'index.js', 'index.ts']
      .filter((f): f is string => typeof f === 'string')
      .map((f) => f.replace(/^\.\//, ''))
      .find((f) => files.includes(f)) ??
    files.find((f) => /\.(?:[cm]?js|py|ts|sh|rb)$/.test(f)) ??
    files[0]
  const name = (
    title ||
    (typeof pkg?.name === 'string' && pkg.name) ||
    path.split('/').pop() ||
    'Project'
  ).slice(0, 64)
  const visible: string[] = []
  const note: string[] = []
  let runner: Runner | undefined
  if (html) {
    // HTML describes the entry point, not the user's intended interaction.
    if (/<script\b|\son\w+=/i.test(source)) {
      runner = { kind: 'browser', steps: [] }
      if (entry === 'index.html' && (pkg?.devDependencies?.vite || pkg?.dependencies?.vite)) {
        const locked = entries.some((f) =>
          ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json'].includes(f.path),
        )
        if (locked) {
          runner.web = {
            path: '/',
            port: 4173,
            ...(!pkg?.scripts?.build
              ? { build: ['node', 'node_modules/vite/bin/vite.js', 'build', '--outDir', 'dist'] }
              : {}),
          }
          note.push(
            'Vite project with a lockfile. Build and serve will install locked dependencies and build each revision. Use Test setup before importing a change.',
          )
        } else
          note.push(
            github
              ? 'Vite project. Commit an npm or pnpm lockfile and enable Build and serve before testing setup.'
              : 'Local Vite project. Leave Setup empty to build offline with this checkout’s installed dependencies. Use Test setup to check the original before importing a change.',
          )
      } else if (/\.(tsx?|jsx)(?:["'?])/i.test(source))
        note.push(
          'This looks like an unbuilt app. Enable Build and serve under Runtime commands if available, or provide runnable HTML and local assets.',
        )
    }
    if (files.filter((f) => f.endsWith('index.html')).length > 1)
      note.push('Multiple pages found. Check the entry file and release scope.')
  } else {
    const runtime = /\.(?:[cm]?js|ts)$/.test(entry)
      ? 'node'
      : entry.endsWith('.py')
        ? 'python3'
        : entry.endsWith('.rb')
          ? 'ruby'
          : entry.endsWith('.sh')
            ? 'sh'
            : undefined
    runner = {
      kind: 'cli',
      command: runtime ? [runtime, entry] : [],
      ...(runtime === 'node' && !entry.endsWith('.ts')
        ? { check: ['node', '--check', entry] }
        : {}),
    }
    if (!runtime)
      note.push('No runnable entry detected. Review the diff or configure an offline check.')
  }
  const profile: Contract = {
    name,
    entry,
    repository: true,
    editable: [],
    visible,
    runner,
  }
  return { path, base, files, profile, github, excerpts, note: note.join(' ') }
}

export function preview({ excerpts: _, ...scan }: Scan): Inspection {
  return scan
}

export function validatedProfile(input: unknown, files: string[]) {
  const result = contract.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error((issue.path.join(' · ') || 'Project settings') + ' — ' + issue.message)
  }
  const profile = result.data
  const available = new Set(files)
  for (const f of [profile.entry, ...profile.editable]) {
    if (!available.has(f))
      throw new Error('Missing or unsupported source file: ' + f + '. Review project settings.')
  }
  return profile
}

export function configure(
  scan: Inspection,
  id: string,
  input: unknown = scan.profile,
  base?: string,
): Project {
  if (base && base !== scan.base) throw new Error('The branch changed. Scan the project again.')
  const { path, github, files } = scan
  const profile = validatedProfile(input, files)
  return { id, version: crypto.randomUUID(), path, github, ...profile }
}
