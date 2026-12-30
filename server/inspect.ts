import type { Project, Run, SecondOpinion } from '../src/model.ts'
import type { Builder } from './builder.ts'
import type { WebHost } from './providers/browser.ts'
import { visualSheet } from './providers/visual.ts'
import { optionalObservation } from './execute.ts'
import { challenge, refine, type ChatContext } from './objective.ts'
import { observedProject, rehearseProject } from './verify.ts'
import { discoverAt, projectContext } from './project-map.ts'
import { opinionSubject, previewable, type InspectionRequest } from './inspection.ts'

// I/O lives at the edges. Callers provide a pinned repository, the selected
// provider, and optional media. An inspection never proposes a commit.
type InspectOptions = {
  builder?: Builder
  host?: WebHost
  image?: () => Promise<string>
  review?: Run
  dir?: string
  check?: () => void
  chat?: ChatContext
}
type Results = {
  test: { base: string; checks: Awaited<ReturnType<typeof rehearseProject>>['checks'] }
  discover: ReturnType<typeof discoverAt>
  context: ReturnType<typeof projectContext>['plan']
  preview: { base: string; image: string }
  refine: Awaited<ReturnType<typeof refine>> & { base: string }
  opinion: SecondOpinion
}

export function inspectProject<K extends InspectionRequest['kind']>(
  project: Project,
  base: string,
  request: InspectionRequest & { kind: K },
  signal: AbortSignal,
  options?: InspectOptions,
): Promise<Results[K]>
export async function inspectProject(
  project: Project,
  base: string,
  request: InspectionRequest,
  signal: AbortSignal,
  options: InspectOptions = {},
) {
  const { builder, host, check } = options
  signal.throwIfAborted()
  switch (request.kind) {
    case 'test': {
      const { checks } = await rehearseProject(project, base, signal, 'checks', { host })
      return { base, checks }
    }
    case 'discover':
      return discoverAt({ ...request.input, path: project.path, base })
    case 'context': {
      const { input } = request
      if (input.version !== (project.version ?? project.id))
        throw Error('Project settings changed. Reopen the task.')
      if (input.observe && !project.shareRuntime)
        throw Error('Enable runtime sharing in project settings first.')
      const p = input.observe ? await observedProject(project, base, signal, host) : project
      return projectContext(p, base, input.goal).plan
    }
    case 'preview': {
      previewable(project)
      const { image } = await rehearseProject(project, base, signal, 'preview', { host })
      if (!image) throw Error('The project did not produce a browser preview.')
      return { base, image }
    }
    case 'refine': {
      const { input, preferences } = request
      if (!builder?.ask) throw Error('Select a builder with planning support.')
      if (input.contextBase && input.contextBase !== base)
        throw Error('Project changed. Refresh the project context.')
      const p =
        input.proof && input.proof.kind !== 'browser'
          ? project
          : await optionalObservation(project, base, signal, host)
      check?.()
      const image = input.screenshot ? await options.image?.() : undefined
      if (input.screenshot && !image)
        throw Error('Screenshot preview expired. Preview the app again.')
      const result = await refine(
        p,
        base,
        input,
        preferences,
        builder.ask,
        signal,
        image,
        builder.native,
        options.chat,
      )
      return { ...result, base }
    }
    case 'opinion': {
      const { input } = request
      if (!builder?.ask || !options.review) throw Error('This reviewer is unavailable.')
      const subject = opinionSubject(options.review, input.screenshots)
      const result = await challenge(subject, builder.ask, signal, async () => {
        if (!options.dir) throw Error('Missing verification media.')
        const sheet = await visualSheet(
          options.dir,
          subject,
          AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          undefined,
          true,
        )
        signal.throwIfAborted()
        check?.()
        return sheet
      })
      signal.throwIfAborted()
      check?.()
      if (!result || result.verdict === 'unavailable')
        throw Error(
          'No verified response from ' +
            input.agent +
            '. Check your subscription login and usage limits, then try again.',
        )
      return { ...input, ...result, verdict: result.verdict } satisfies SecondOpinion
    }
  }
}
