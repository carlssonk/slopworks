export type Role = 'host' | 'guest'
export type Step = { role?: Role } & (
  | { click: string }
  | { fill: string; value: string }
  | { press: string }
  | { visible: string }
  | { text: string }
)
export type Runner = {
  setup?: string[]
  check?: string[]
} & (
  | { kind: 'cli'; command: string[] }
  | { kind: 'browser'; steps: Step[] }
  | { kind: 'game'; seed: number; steps: Step[] }
)
export interface Contract {
  runner?: Runner
  configPath?: string
  name: string
  entry: string
  editable: string[]
  visible: string[]
}
export interface Project extends Contract {
  github?: { branch: string }
  id: string
  path: string
}
export type Status =
  | 'publishing'
  | 'building'
  | 'verifying'
  | 'review'
  | 'approved'
  | 'rejected'
  | 'revised'
  | 'failed'
  | 'cancelled'
// Pixel coordinates on the parent revision's verified After screenshot.
export interface Region {
  device: View
  x: number
  y: number
  width: number
  height: number
}
export interface Run {
  id: string
  project: string
  goal: string
  criteria: string
  provider: 'Sample' | 'Codex' | 'External agent' | 'Cloud agent'
  time: number
  status: Status
  branch: string
  base: string
  candidate?: string
  refNamespace?: 'refs/slopworks/'
  parent?: string
  feedback?: string
  region?: Region
  moment?: Moment
  // Keep the evidence layout with the run, even if the project later switches runners.
  recording?: { kind: Runner['kind']; seed?: number }
  reason?: string
  revision: number
  diff?: string
  checks?: string[]
  error?: string
}
export interface State {
  agent?: Run['provider']
  cloud?: boolean
  preview?: boolean
  projects: Project[]
  runs: Run[]
  timeout: number
}
export const busy = (r: Run) =>
  r.status === 'publishing' || r.status === 'building' || r.status === 'verifying'
export interface Moment {
  device: View
  seconds: number
}
export const devices = {
  desktop: { width: 1280, height: 580 },
  mobile: { width: 390, height: 844 },
}

export const views = {
  ...devices,
  terminal: devices.desktop,
  host: devices.desktop,
  guest: devices.desktop,
}
export type View = keyof typeof views
export function viewsFor(kind?: Runner['kind']): View[] {
  if (kind === 'game') return ['host', 'guest']
  if (kind === 'cli') return ['terminal']
  return ['desktop', 'mobile']
}
