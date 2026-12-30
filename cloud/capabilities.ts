import { capabilities } from '../server/capabilities.ts'
import type { Target } from '../src/model.ts'
import type { Records } from './database.ts'
import type { Source } from './github.ts'

export function personalAccess(state: Records, target: Target) {
  if (target.agent === 'Claude Code Cloud') {
    const probe = state.claudeProbe?.status === 'passed' ? state.claudeProbe : undefined
    return { native: !!probe?.native, inspect: !!probe?.inspect, ask: !!probe, snapshot: true }
  }
  const m = state.machines.find((m) => m.id === target.machine)
  const native = !!m?.native && target.agent !== 'Codex Cloud'
  return {
    native,
    inspect: native && !!m?.inspect,
    ask: !!m?.agents.includes(target.agent),
    snapshot: false,
  }
}
export function hostedCapabilities(state: Records, source: Source) {
  const builder = state.target
    ? personalAccess(state, state.target)
    : {
        native: source.managedPlanning !== 'files',
        ask: !!source.managedPlanning,
      }
  return capabilities(builder)
}
