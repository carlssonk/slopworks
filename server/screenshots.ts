import type { Project, Run } from '../src/model.ts'

// Preview IDs are short-lived capabilities. Neither the pixels nor the ID
// belong in state.json, the prompt text, the diff or a subsequent run.
type Preview = {
  project: Project
  base: string
  agent: string
  image: string
}
export class Screenshots {
  private previews = new Map<string, Preview>()
  private staged = new WeakMap<Run, string>()

  keep(preview: Preview) {
    const id = crypto.randomUUID()
    if (this.previews.size >= 6) this.previews.delete(this.previews.keys().next().value!)
    this.previews.set(id, preview)
    setTimeout(() => this.previews.delete(id), 15 * 60_000).unref()
    return { id, base: preview.base }
  }

  get(id: string, project: Project, agent: string, base?: string) {
    const preview = this.previews.get(id)
    if (
      !preview ||
      preview.project !== project ||
      preview.agent !== agent ||
      (base && preview.base !== base)
    )
      throw Error(
        'Screenshot preview expired or the project or agent changed. Preview the app again.',
      )
    return preview.image
  }

  stage(id: string, run: Run, project: Project) {
    this.staged.set(run, this.get(id, project, run.provider, run.base))
    run.screenshots = true
    this.previews.delete(id)
  }

  take(run: Run) {
    const image = this.staged.get(run)
    this.staged.delete(run)
    return image
  }
}
