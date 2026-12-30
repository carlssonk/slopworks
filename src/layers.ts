import type { Run } from './model'

// A normal task sends the owner's prompt to the CLI and collects the result.
// Anything Slopworks adds to that has to be chosen for the task.
export const layerNames = ['guidance', 'captures', 'criteria', 'repair', 'challenge'] as const
export type Layer = (typeof layerNames)[number]

export const layerLabels: Record<Layer, { label: string; detail: string }> = {
  guidance: {
    label: 'Project guidance',
    detail: 'Adds your goals, principles, confirmed memory and visual preferences to the prompt.',
  },
  captures: {
    label: 'Agent screenshots',
    detail: 'Asks the agent to capture the affected scene before and after its change.',
  },
  criteria: {
    label: 'Acceptance criteria and demo',
    detail:
      'Checks the original first, writes criteria for the agent and plans a browser demo. Uses two or three more calls.',
  },
  repair: {
    label: 'Automatic repair',
    detail: 'Sends a failed demo back to the agent once. Includes acceptance criteria.',
  },
  challenge: {
    label: 'Independent challenge',
    detail: 'Asks for a separate critique of the finished change. Uses one more call.',
  },
}

// Tasks saved before layers existed, and Explore and Autopilot, keep the full
// workflow they were started with.
export function layered(run: Pick<Run, 'layers'>, layer: Layer) {
  return !run.layers || run.layers.includes(layer)
}

// A failed check on a finished change is information for the review. Recording
// a demo or repairing a visual defect must succeed to replace a good review.
export function advisory(run: Pick<Run, 'layers' | 'rerecord' | 'visualRepair'>) {
  return !!run.layers && !run.rerecord && !run.visualRepair
}

// Demos and captures need an app to open.
export function offeredLayers(browser: boolean, layers: readonly Layer[] = layerNames) {
  return withRequired(layers).filter(
    (name) => browser || name === 'guidance' || name === 'challenge',
  )
}

export function withRequired(layers: readonly Layer[], criteria = false): Layer[] {
  const chosen = new Set(layers)
  if (criteria || chosen.has('repair')) chosen.add('criteria')
  return layerNames.filter((name) => chosen.has(name))
}
