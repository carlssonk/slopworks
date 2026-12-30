import type { Builder } from './builder.ts'

// Adapters report operations they can perform. The product and the scheduler
// must use the same answer when deciding which features can run.
export type Capabilities = {
  workspace: 'native' | 'snapshot' | 'files'
  planning: 'checkout' | 'files' | 'unavailable'
}

export function capabilities({
  native,
  ask,
  inspect = native,
  snapshot,
}: {
  native?: boolean
  ask: boolean
  inspect?: boolean
  snapshot?: boolean
}): Capabilities {
  return {
    workspace: native ? 'native' : snapshot ? 'snapshot' : 'files',
    planning: !ask ? 'unavailable' : native && inspect ? 'checkout' : 'files',
  }
}
export function localCapabilities(builder: Builder) {
  return capabilities({ native: builder.native, ask: !!builder.ask })
}
