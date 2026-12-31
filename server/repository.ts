import type { Project } from '../src/model.ts'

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
export function writable(p: Project, path: string) {
  return (
    shareable(path) &&
    path.length <= 320 &&
    !path.split('/').some((s) => s.startsWith('.') || s.endsWith('.') || s.trim() !== s) &&
    !/(^|\/)(?:AGENTS\.md|CLAUDE\.md|Jenkinsfile|CODEOWNERS)$/i.test(path) &&
    !p.guidance?.includes(path)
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
