import type { z } from 'zod'
import type { contract, steps } from '../server/contract.ts'
import type { feedback } from '../server/decision.ts'

export type Contract = z.output<typeof contract>
export type Runner = NonNullable<Contract['runner']>
export type Step = z.output<typeof steps>[number]
export type Region = NonNullable<z.output<typeof feedback>['region']>
export type Moment = NonNullable<z.output<typeof feedback>['moment']>

export interface Inspection {
  releaseBranch?: string
  path: string
  base: string
  files: string[]
  profile: Contract
  note: string
  github?: { branch: string }
}
export interface Repository extends Contract {
  // Previously selected documentation stays protected on upgraded projects.
  guidance?: string[]
  releaseBranch?: string
  folder?: string
  readOnly?: boolean
  regressions?: import('../server/proof.ts').Regression[]
  version?: string
  disconnected?: boolean
  github?: { branch: string }
  id: string
  path: string
}
// The primary repository supplies the default runnable surface. Additional
// repositories have independent access, version, runtime and regression rules.
export interface Project extends Repository {
  primaryId?: string
  linked?: Repository[]
  integration?: string[]
}
export interface Revision {
  source?: string
  id: string
  key: string
  branch: string
  base: string
  readOnly: boolean
  candidate?: string
  commitCount?: number
  diff?: string
  verification?: import('./verification.ts').Verification
  checks?: string[]
  published?: boolean
}
// Older projects predate settings versions. The initial version was the project ID.
export function projectVersion(p: Project) {
  return p.version ?? p.id
}
export function codeOnly(runner?: Runner) {
  return runner?.kind === 'cli' && !runner.command.length
}
export function supportsProof(runner: Runner | undefined, kind: NonNullable<Run['proof']>['kind']) {
  return !codeOnly(runner) && runner?.kind === (kind === 'startup' ? 'browser' : kind)
}

export function repositories(p: Project): Repository[] {
  const { linked, primaryId, integration: _check, ...main } = p
  return [{ ...main, id: primaryId ?? p.id }, ...(linked ?? [])]
}
export function repoNames(p: Project) {
  const used = new Set<string>()
  return repositories(p).map((repo) => {
    const stem =
      repo.folder ||
      repo.path
        .split('/')
        .pop()!
        .replace(/[^A-Za-z0-9_-]+/g, '-')
        .slice(0, 52) ||
      'repository'
    let key = stem,
      i = 2
    while (used.has(key.toLowerCase())) key = stem + '-' + i++
    used.add(key.toLowerCase())
    return { ...repo, key }
  })
}
export type Status =
  | 'queued'
  | 'publishQueued'
  | 'publishing'
  | 'building'
  | 'verifying'
  | 'review'
  | 'approved'
  | 'rejected'
  | 'revised'
  | 'answered'
  | 'failed'
  | 'cancelled'
export const agentNames = { codex: 'Codex', claude: 'Claude Code' } as const
export type Agent = keyof typeof agentNames
export const agents = Object.keys(agentNames) as Agent[]
export type TaskMessage = {
  role: 'user' | 'agent' | 'system'
  text: string
  time: number
  review?: string
  requestId?: string
  attachment?: string
  region?: Region
  moment?: Moment
}
export interface Task {
  id: string
  project: string
  repository: string
  agent: Agent
  terminal?: boolean
  activity?: string
  draft?: { base: string; version: string }
  title: string
  status: 'working' | 'question' | 'answered' | 'verifying' | 'review' | 'stopped' | 'failed'
  messages: TaskMessage[]
  updated: number
  pending?: string
  review?: string
  autopilot?: string
}
export const taskBusy = (t: Task) => t.status === 'working' || t.status === 'verifying'

export interface Run {
  task?: string
  // Autopilot steps depend on earlier reviews. They do not replace them like revisions do.
  autopilot?: { id: string; step: number; previous?: string; suggestions?: string[] }
  // Imported refs are display metadata. Only pinned object IDs can be released.
  source?: string
  imported?: boolean
  changeRequest?: { text: string; region?: Region; moment?: Moment }
  repositories?: Revision[]
  previewRepo?: string
  historyNote?: string
  evidenceRevision?: string
  proof?: import('../server/proof.ts').OwnerProof
  saveRegression?: import('../server/proof.ts').Regression
  defect?: boolean
  native?: boolean
  agentCapture?: Scene
  delivered?: number
  decided?: number
  profileVersion?: string
  repository?: boolean
  // Read-only notes from older reviews. No proposed commands are executed.
  proposal?: { claim: string; command?: string[] }
  builderReport?: { commands: string[]; observation: string }
  id: string
  project: string
  goal: string
  criteria: string
  provider: string
  time: number
  status: Status
  timeout?: number
  branch: string
  base: string
  candidate?: string
  commitCount?: number
  refNamespace?: 'refs/slopworks/'
  parent?: string
  refresh?: boolean
  rerecord?: boolean
  requirements?: import('../server/feature.ts').Acceptance
  feature?: import('../server/feature.ts').Feature
  feedback?: string
  answer?: string
  region?: Region
  moment?: Moment
  // Keep the evidence layout with the run, even if the project later switches runners.
  recording?: { kind: 'game'; seed: number } | { kind: 'browser' | 'cli' }
  reason?: string
  revision: number
  diff?: string
  verification?: import('./verification.ts').Verification
  checks?: string[]
  error?: string
}
export interface Scene {
  id: string
  label: string
  width: number
  height: number
  video: boolean
}

export interface State {
  tasks?: Task[]
  terminalProjects?: Record<string, string>
  agents?: Agent[]
  access?: 'local' | 'phone'
  emailLogin?: boolean
  autopilots?: Autopilot[]
  scenes?: Record<string, Scene[]>
  cloud?: boolean
  updating?: number
  githubApp?: boolean
  backend?: 'Actions' | 'Sandbox'
  disconnected?: Project[]
  projects: Project[]
  runs: Run[]
  timeout: number
}
export function terminalEnabled(state: State, project: Project) {
  return state.terminalProjects?.[project.id] === projectVersion(project)
}
export const autopilotModes = ['focused', 'open-ended'] as const
export interface Autopilot {
  mode?: (typeof autopilotModes)[number]
  selectionReason?: string
  id: string
  project: string
  repository: string
  profileVersion: string
  bases: Record<string, string>
  goal: string
  started: number
  limit?: number
  until?: number
  stopped?: string
}
const active = new Set<Status>(['queued', 'publishQueued', 'publishing', 'building', 'verifying'])
export const busy = (r: Run) => active.has(r.status)
const devices = {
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
export function captureUrl(
  id: string,
  view: View | `scene-${string}`,
  side: 'before' | 'after' = 'after',
) {
  return `./api/media/${id}/${view}-${side}`
}
export function viewsFor(kind?: Runner['kind']): View[] {
  if (kind === 'game') return ['host', 'guest']
  if (kind === 'cli') return ['terminal']
  return ['desktop', 'mobile']
}
