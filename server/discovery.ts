import { checkSnapshotCapacity, guidance, validateProject } from './git.ts'
import { discoveryInputs, localQuery } from './links.ts'
import { rotateSources } from './source-scope.ts'
import { projectContext } from './project-map.ts'
import { permitted, type Project, type Repository } from '../src/model.ts'
import type { DiscoverySources } from './standing.ts'

// Ranking depends on the contents of the pinned tree, including import edges
// and tests. Run it at the checkout on either host. API tree listings alone
// cannot establish the same context.
export function discoverySources(
  p: Project,
  base: string,
  goal: string,
  rotation?: string,
  linked?: { repo: Repository & { key: string }; base: string }[],
): DiscoverySources {
  function context(repo: Project, sha: string, query: string) {
    checkSnapshotCapacity(validateProject(repo, sha))
    const project = rotation ? { ...repo, editable: rotateSources(repo.editable, rotation) } : repo
    const { plan, editable, readOnly } = projectContext(project, sha, query, rotation)
    return { editable, readOnly, guidance: guidance(project, sha), total: plan.scanned }
  }
  if (linked) {
    const rows = linked.map(({ repo, base }) => ({
      repo,
      ...context(repo, base, localQuery(repo.key, goal)),
    }))
    return { ...discoveryInputs(rows, goal), total: permitted(p).length }
  }
  const { editable, readOnly, guidance: guides, total } = context(p, base, goal)
  return {
    files: editable,
    guides,
    references: p.contextFiles?.length ? readOnly : undefined,
    total: p.repository ? total : permitted(p).length,
  }
}
