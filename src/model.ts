export type Role = 'host' | 'guest'
export type Step = { role?: Role } & (
  | { click: string }
  | { fill: string; value: string }
  | { press: string }
  | { visible: string }
  | { text: string }
)
export type WebRuntime = {
  build?: string[]
  start?: string[]
  port: number
  path: string
}
export type Runner = {
  setup?: string[]
  check?: string[]
} & (
  | { kind: 'cli'; command: string[] }
  | { kind: 'browser'; steps: Step[]; web?: WebRuntime }
  | { kind: 'game'; seed: number; steps: Step[]; web?: WebRuntime }
)
export interface Contract {
  repository?: boolean
  runner?: Runner
  instructions?: string
  guidance?: string[]
  name: string
  entry: string
  editable: string[]
  visible: string[]
}
export interface Inspection {
  path: string
  base: string
  files: string[]
  guides: string[]
  profile: Contract
  note: string
  github?: { branch: string }
}
export interface Project extends Contract {
  version?: string
  disconnected?: boolean
  github?: { branch: string }
  id: string
  path: string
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
export type PersonalAgent = 'Codex' | 'Claude Code' | 'Codex Cloud'
export type Target =
  { machine: string; agent: PersonalAgent } | { machine: 'routine'; agent: 'Claude Code Cloud' }
export type Machine = {
  id: string
  name: string
  agents: PersonalAgent[]
  slots: number
  seen: number
  paused?: boolean
}
export const online = (m: Machine) => m.seen > Date.now() - 60000
export type ClaudeTest = {
  id: string
  deadline: number
  status: 'waiting' | 'generating' | 'passed' | 'failed'
  session?: string
  error?: string
}
export type ClaudeSession = {
  task: string
  id?: string
  stage: 'criteria' | 'build' | 'plan' | 'repair' | 'visual' | 'brief' | 'review'
  status: 'waiting' | 'generating' | 'complete' | 'failed' | 'stopped'
}
export type LocalReviewer = 'Codex' | 'Claude Code' | 'adapter'
export interface Preference {
  id: string
  text: string
  source?: string
}
export interface PreferenceBook {
  version: number
  rules: Preference[]
}
export interface StudioAssignment {
  id: string
  role: 'Atlas' | 'Mika' | 'Scout' | 'Slopworks'
  stage:
    'brief' | 'build' | 'baseline' | 'verify' | 'plan' | 'review' | 'visual' | 'correct' | 'restore'
  input: string
  dependencies: string[]
  attempt: number
  state: 'running' | 'complete' | 'failed' | 'cancelled'
  started: number
  ended?: number
  result?: string
  failure?: string
}
export interface SplitPart {
  id: string
  task: string
  files: string[]
  state: 'waiting' | 'building' | 'ready' | 'failed'
  attempt: number
  sha?: string
  error?: string
}
export type SplitBuilder = 'default' | 'Codex' | 'Claude Code'
export interface Split {
  builders: [SplitBuilder, SplitBuilder]
  plan?: {
    interface: string
    order: 'parallel' | 'sequence'
    integrator: 1 | 2
    parts: [SplitPart, SplitPart]
  }
  soloReason?: string
  conflicts?: string[]
  correctedBy?: number
  integrated?: string
}
export interface Studio {
  split?: Split
  team?: import('./team.ts').Team
  connections?: Record<import('./team.ts').Teammate, string>
  localAgent?: State['localAgent']
  started?: number
  ended?: number
  brief?: import('../server/studio-contract.ts').Brief
  review?: import('../server/studio-contract.ts').Verdict
  reviewedSha?: string
  correction?: { sha: string; reason: string }
  assignments: StudioAssignment[]
}
export interface Run {
  autonomy?: string
  explore?: {
    localAgent?: State['localAgent']
    options: Run[]
    chosen?: string
    correction?: string
    started?: number
  }
  exploreAgent?: State['localAgent']
  direction?: string
  fromOption?: string
  studio?: Studio
  preferences?: string[]
  handledSuggestions?: string[]
  autoVisualRepair?: boolean
  reviewer?: Target
  localReviewer?: LocalReviewer
  visualRepair?: import('../server/visual.ts').VisualDefect
  visualRepairSkipped?: string
  visual?: import('../server/visual.ts').VisualReview
  dismissed?: boolean
  retryOf?: string
  attempt?: number
  profileVersion?: string
  saved?: { source: string; sha: string }
  resume?: 'verification' | 'build'
  publicationFailures?: { time: number; error: string }[]

  repository?: boolean
  builderReport?: { commands: string[]; observation: string }
  sessions?: ClaudeSession[]
  id: string
  project: string
  goal: string
  criteria: string
  target?: Target
  provider: 'Sample' | Target['agent'] | 'External agent' | 'Cloud agent'
  time: number
  status: Status
  timeout?: number
  awaitingVerification?: boolean
  branch: string
  base: string
  candidate?: string
  refNamespace?: 'refs/slopworks/'
  parent?: string
  refresh?: boolean
  rerecord?: boolean
  feature?: import('../server/feature.ts').Feature
  repaired?: boolean
  repairReason?: string
  requirements?: import('../server/feature.ts').Acceptance
  phase?: 'criteria' | 'plan' | 'repair'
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
  autonomy?: import('../server/autonomy.ts').AutonomyState
  autonomyAvailable?: boolean
  autonomyConnection?: import('../server/autonomy.ts').Settings['connection']
  team?: import('./team.ts').Team
  studioAvailable?: boolean
  splitAvailable?: boolean
  exploreAvailable?: boolean
  approachConnection?: string
  occupiedSlots?: number
  preferences?: Record<string, PreferenceBook>
  autoVisualRepair?: boolean
  reviewer?: Target
  localReviewer?: LocalReviewer
  agent?: Run['provider']
  cloud?: boolean
  githubApp?: boolean
  machines?: Machine[]
  target?: Target
  localAgent?: 'Codex' | 'Claude Code'
  parallel?: number
  routine?: boolean
  claude?: { mode: 'environment' | 'saved' | 'available' | 'unconfigured'; test?: ClaudeTest }
  backend?: 'Actions' | 'Sandbox'
  preview?: boolean
  disconnected?: Project[]
  projects: Project[]
  runs: Run[]
  timeout: number
}
export const directionKey = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, ' ')
    .trim()

export const queued = (r: Run) => r.status === 'queued' || r.status === 'publishQueued'
export const busy = (r: Run) =>
  queued(r) || r.status === 'publishing' || r.status === 'building' || r.status === 'verifying'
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

export const usingBuilder = (run: Run, machine: string) =>
  (run.status === 'building' || !!run.phase || (!!run.studio && run.status === 'verifying')) &&
  !run.awaitingVerification &&
  run.target?.machine === machine

// Suggest only owner-authored examples. Agent findings and source code
// never become project guidance through this path.
export function preferenceExamples(run: Run, book?: PreferenceBook) {
  const examples: { source: string; kind: string; text: string }[] = []
  if (run.recording?.kind === 'cli' || run.provider === 'Sample') return examples
  function offer(kind: string, text: string) {
    const source = run.id + '/' + kind
    if (
      !run.handledSuggestions?.includes(source) &&
      !book?.rules.some((rule) => preferenceKey(rule.text) === preferenceKey(text))
    )
      examples.push({ source, kind, text })
  }
  if (run.status === 'approved') offer('Approved', run.goal)
  if (run.status === 'rejected' && run.reason) offer('Rejected', run.reason)
  if (run.feedback && run.parent && !run.rerecord && !run.visualRepair && !run.retryOf)
    offer('Redirected', run.feedback)
  return examples
}

export function preferenceKey(text: string) {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

export function projectSuggestions(state: State, project: string) {
  type Example = ReturnType<typeof preferenceExamples>[number]
  const groups = new Map<string, Example & { goal: string; revision: number; sources: string[] }>()
  for (const run of state.runs) {
    if (run.project !== project) continue
    for (const example of preferenceExamples(run, state.preferences?.[project])) {
      const key = example.kind + '/' + preferenceKey(example.text)
      const group = groups.get(key)
      if (group) group.sources.push(example.source)
      else
        groups.set(key, {
          ...example,
          goal: run.goal,
          revision: run.revision,
          sources: [example.source],
        })
    }
  }
  return [...groups.values()].sort((a, b) => b.sources.length - a.sources.length)
}
