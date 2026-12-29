import type { Source } from './github.ts'
import type { Project, Run } from '../src/model.ts'
import { pin, selectedRepos, pinned, branchStatus } from '../server/links.ts'

export async function remotePins(source: Source, p: Project, ids?: string[]) {
  const selected = selectedRepos(p, ids)
  if (!p.linked?.length) return
  return Promise.all(
    selected.map(async (repo) =>
      pin(repo, { base: await source.head(repo), branch: repo.github!.branch }),
    ),
  )
}
export async function remoteStatus(source: Source, p: Project, run: Run) {
  const rows = pinned(p, run)
  return branchStatus(
    run,
    await Promise.all(
      rows.map(async ({ repo }) =>
        pin(repo, { base: await source.head(repo), branch: repo.github!.branch }),
      ),
    ),
  )
}
export async function remoteHead(source: Source, p: Project, run: Run, original = false) {
  if (!run.repositories) return source.head(p)
  const status = await remoteStatus(source, p, run)
  if (status.changed.length || (original && status.applied))
    throw Error('A repository changed. Open Approve to check the latest revisions.')
  return status.head
}
