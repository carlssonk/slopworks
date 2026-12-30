import { z } from 'zod'
import type { Project } from '../src/model.ts'

export const workspacePartBytes = 16 * 1024 * 1024
export const workspaceMaxParts = 16

// Shared by the Worker, Git import and the separate publisher. The snapshot
// contains tracked sources and assets only. Never copy a checkout's .git.
export function shareable(path: string) {
  return !path
    .split('/')
    .some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /^(?:\.git|\.gitmodules|\.gitattributes|\.github|\.gitlab|\.gitlab-ci\.yml|\.circleci|\.ssh|\.aws|\.config|\.claude|\.cursor|\.codex|\.vscode|\.idea|\.gnupg|\.slopworks|node_modules|\.venv|\.npmrc|\.pypirc|\.netrc|\.env(?:\..*)?|id_(?:rsa|ed25519|ecdsa)|\.yarnrc(?:\.yml)?|\.git-credentials|\.docker)$/i.test(
          part,
        ) ||
        /(?:^|[._-])(?:secrets?|credentials?|private[-_]?key|service[-_]?account|tokens?)(?:[._-]|$)|\.(?:pem|p12|pfx|key|keystore|jks)$/i.test(
          part,
        ) ||
        /[\\:\x00-\x1f\x7f]/.test(part),
    )
}
export type Changes = Record<string, string | null>
const png = z
  .string()
  .min(32)
  .max(4 * 1024 * 1024)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
export const capturePair = z.strictObject({ before: png, after: png })
export type CapturePair = z.infer<typeof capturePair>
export const sceneSource = z.string().trim().min(1).max(16000)
export const reportSchema = z.strictObject({
  commands: z.array(z.string().trim().min(1).max(240)).min(1).max(12),
  observation: z.string().trim().min(1).max(800),
})
export function writable(p: Project, path: string) {
  return (
    shareable(path) &&
    path.length <= 320 &&
    !path.split('/').some((s) => s.startsWith('.') || s.endsWith('.') || s.trim() !== s) &&
    !/(^|\/)(?:AGENTS\.md|CLAUDE\.md|Jenkinsfile|CODEOWNERS)$/i.test(path) &&
    !p.guidance?.includes(path) &&
    (!!p.runner || /\.(css|html)$/.test(path))
  )
}
export function reviewable(path: string) {
  return (
    path.length <= 1024 &&
    path
      .split('/')
      .every(
        (part) =>
          part &&
          part !== '.' &&
          part !== '..' &&
          part.toLowerCase() !== '.git' &&
          !/[\\\x00-\x1f\x7f]/.test(part),
      )
  )
}
export function checkedChanges(p: Project, input: unknown, native = false): Changes {
  if ((!native && !p.repository) || !input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Invalid repository changes.')
  const entries = Object.entries(input)
  if (!entries.length || entries.length > 100)
    throw new Error('Submit between 1 and 100 changed files.')
  let size = 0
  for (const [path, value] of entries) {
    if (
      !(native ? reviewable(path) : writable(p, path)) ||
      (value === null
        ? path === p.entry
        : typeof value !== 'string' ||
          value.includes('\0') ||
          new TextDecoder('utf-8', { ignoreBOM: true }).decode(new TextEncoder().encode(value)) !==
            value)
    )
      throw new Error('Invalid repository edit for ' + path.slice(0, 320))
    size += value?.length ?? 0
  }
  if (size > 4_000_000) throw new Error('Repository edits exceed four million characters.')
  return Object.fromEntries(entries)
}
