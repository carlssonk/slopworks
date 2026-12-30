import { constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { cp, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import type { Project } from '../src/model.ts'

// Run only the local Vite CLI, never a package-manager script. The build, its
// config and its plugins run under the same isolation as other project commands.
export async function buildVite(
  p: Project,
  root: string,
  signal: AbortSignal,
  execute: (root: string, command: string[], signal: AbortSignal) => Promise<unknown>,
) {
  if (
    !p.runner ||
    p.runner.kind === 'cli' ||
    p.runner.web ||
    p.runner.setup ||
    p.entry !== 'index.html' ||
    !existsSync(join(root, 'package.json'))
  )
    return root
  const manifest = readFileSync(join(root, 'package.json'))
  let pkg
  try {
    pkg = JSON.parse(manifest.toString())
  } catch {
    return root
  }
  if (!pkg?.devDependencies?.vite && !pkg?.dependencies?.vite) return root
  if (p.github)
    throw Error(
      'Vite build needs dependencies. Commit an npm or pnpm lockfile and enable Build and serve in project settings.',
    )
  const modules = join(p.path, 'node_modules')
  const target = join(root, 'node_modules')
  if (existsSync(target)) throw Error('Local Vite builds require untracked node_modules.')
  if (!existsSync(modules) || realpathSync(modules) !== modules)
    throw Error(
      'Local Vite build needs dependencies installed in this checkout. Install them and retry.',
    )
  for (const file of ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock']) {
    const local = join(p.path, file)
    const pinned = join(root, file)
    if (!existsSync(pinned) && !existsSync(local)) continue
    if (
      !existsSync(local) ||
      !existsSync(pinned) ||
      realpathSync(local) !== local ||
      !readFileSync(local).equals(readFileSync(pinned))
    )
      throw Error(
        'Local Vite dependencies differ from the pinned commit (' +
          file +
          '). Check the checkout and reinstall dependencies.',
      )
  }
  // Preserve pnpm's relative links inside a private copy. Never follow links
  // when copying, or bind a writable checkout into a build.
  await cp(modules, target, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
    filter: (path) => {
      signal.throwIfAborted()
      return !path.startsWith(join(modules, '.vite'))
    },
  })
  const output = await mkdtemp(join(root, '.slopworks-dist-'))
  try {
    await execute(
      root,
      ['node', 'node_modules/vite/bin/vite.js', 'build', '--outDir', output, '--logLevel', 'warn'],
      signal,
    )
    const entry = join(output, p.entry)
    if (!existsSync(entry) || realpathSync(entry) !== entry || !statSync(entry).isFile())
      throw Error('The build did not produce index.html.')
  } catch (e) {
    signal.throwIfAborted()
    throw Error(
      'Local Vite build failed. Check installed dependencies and build errors. ' +
        (e as Error).message,
    )
  }
  return output
}
