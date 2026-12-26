export interface Contract {
  configPath?: string
  name: string
  entry: string
  editable: string[]
  visible: string[]
}
export interface Project extends Contract {
  id: string
  path: string
}
export type Status =
  'building' | 'verifying' | 'review' | 'approved' | 'rejected' | 'revised' | 'failed' | 'cancelled'
// Pixel coordinates on the parent revision's verified After screenshot.
export interface Region {
  device: keyof typeof devices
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
  provider: 'Sample' | 'Codex'
  time: number
  status: Status
  branch: string
  base: string
  candidate?: string
  refNamespace?: 'refs/slopworks/'
  parent?: string
  feedback?: string
  region?: Region
  reason?: string
  revision: number
  diff?: string
  checks?: string[]
  error?: string
}
export interface State {
  projects: Project[]
  runs: Run[]
  timeout: number
}
export const busy = (r: Run) => r.status === 'building' || r.status === 'verifying'
export const devices = {
  desktop: { width: 1280, height: 580 },
  mobile: { width: 390, height: 844 },
}
