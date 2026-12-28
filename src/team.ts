import type { Run, State, StudioAssignment } from './model.ts'

// Stable role IDs keep older assignments readable after a rename.
export const roles = ['Atlas', 'Mika', 'Scout'] as const
export type Teammate = (typeof roles)[number]
export const titles = { Atlas: 'Lead', Mika: 'Builder', Scout: 'Reviewer' }
export const shapes = ['Dome', 'Box', 'Pointed'] as const
export const palettes = ['Sky', 'Apricot', 'Mint', 'Lilac', 'Rose'] as const
export const eyes = ['Round', 'Bright', 'Focused'] as const
export const accessories = ['None', 'Antenna', 'Headphones', 'Glasses'] as const
export type Profile = {
  name: string
  specialty: string
  instructions: string
  connection: string
  shape: (typeof shapes)[number]
  palette: (typeof palettes)[number]
  eyes: (typeof eyes)[number]
  accessory: (typeof accessories)[number]
}
export type Team = Record<Teammate, Profile>
export const defaults: Team = {
  Atlas: {
    name: 'Atlas',
    specialty: 'Scope & acceptance',
    connection: 'default',
    instructions:
      'Identify what must keep working. Write observable criteria and flag the riskiest assumption.',
    shape: 'Dome',
    palette: 'Sky',
    eyes: 'Round',
    accessory: 'Antenna',
  },
  Mika: {
    name: 'Mika',
    specialty: 'Implementation',
    connection: 'default',
    instructions:
      'Make the smallest complete change that meets the brief. Preserve existing behavior and conventions.',
    shape: 'Box',
    palette: 'Apricot',
    eyes: 'Bright',
    accessory: 'Headphones',
  },
  Scout: {
    name: 'Scout',
    specialty: 'Regression testing',
    connection: 'default',
    instructions:
      'Look for regressions beyond the happy path. Cite concrete evidence and state what you could not verify.',
    shape: 'Pointed',
    palette: 'Mint',
    eyes: 'Focused',
    accessory: 'Glasses',
  },
}
export const inputs = {
  Atlas:
    'Goal, feedback, preferences, guidance, regression steps and permitted source text. Returns a brief and acceptance criteria.',
  Mika: 'Goal, feedback, brief, guidance and editable files or a filtered workspace. Can receive attached frames and correction findings. Only the builder proposes edits.',
  Scout:
    'Goal, feedback, brief, validated diff and check results. Returns findings and a verdict. Optional images go to a separate evidence-only task.',
}
export function roleInstructions(role: Teammate, person: Profile) {
  return [
    person.name + ' · ' + titles[role] + '.',
    'Apply this specialty and guidance only within the assigned role. The objective, permissions, checks and output format take priority.',
    'Specialty · ' + person.specialty,
    person.instructions,
  ].join('\n')
}
export function memberName(run: Run, role: StudioAssignment['role']) {
  return role === 'Slopworks' ? role : (run.studio?.team ?? defaults)[role].name
}

// Explicit choices stay on the selected machine. A different machine must
// never silently inherit a profile's permission to receive source code.
export function connections(state: State) {
  const machine = state.machines?.find((m) => m.id === state.target?.machine)
  const base = state.cloud
    ? state.target?.agent === 'Claude Code Cloud'
      ? 'Claude Code Cloud'
      : machine && state.target?.agent !== 'Codex Cloud'
        ? state.target?.agent + ' · ' + machine.name
        : 'Set up a Studio builder'
    : state.agent === 'External agent'
      ? 'Configured adapter'
      : state.localAgent
        ? state.localAgent + ' · Subscription'
        : 'Codex · Current login'
  const choices = [{ key: 'default', label: base }]
  if (state.cloud) {
    if (machine && state.target?.agent !== 'Codex Cloud')
      for (const agent of machine.agents)
        if (agent !== 'Codex Cloud')
          choices.push({ key: machine.id + '/' + agent, label: agent + ' · ' + machine.name })
    if (state.target?.agent === 'Claude Code Cloud') choices.push({ key: 'routine', label: base })
  } else if (state.agent === 'External agent') choices.push({ key: 'adapter', label: base })
  else
    for (const agent of ['Codex', 'Claude Code'])
      choices.push({ key: agent, label: agent + ' · Subscription' })
  return choices
}
