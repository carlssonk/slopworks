export type TaskMode = 'standing' | 'wildcard' | 'objective'
export function supportsDiscovery(p: Project) {
  return !!p.linked?.length || p.runner?.kind === 'browser'
}
export function taskKind(mode?: TaskMode) {
  return mode === 'objective' ? 'Direct' : mode === 'wildcard' ? 'Autopilot' : 'Explore'
}
export function autonomyTitle(plan?: { mode?: TaskMode; goal: string }) {
  return plan?.mode === 'wildcard' ? taskKind(plan.mode) : plan?.goal
}

export function noBuildReason(findings: { note: string }[]) {
  if (findings.length !== 1) return 'No builds started. See the findings for each project.'
  const note = findings[0].note
  // Older sessions did not distinguish an empty response from filtered duplicates.
  return note === 'No new eligible ideas.'
    ? 'Discovery found no new ideas. No further reason was recorded.'
    : note
}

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
  wildcard?: { principles: string[]; goals: string[] }
  contextFiles?: string[]
  agentChecks?: boolean
  shareRuntime?: boolean
  repository?: boolean
  runner?: Runner
  instructions?: string
  guidance?: string[]
  name: string
  entry: string
  editable: string[]
  visible: string[]
}
export interface ContextFile {
  path: string
  access: 'edit' | 'read' | 'guide'
  reason: string
  line?: number
  test?: boolean
}
export interface ContextPlan {
  runtime?: { matched: string[]; added: string[]; omitted: string[] }
  base: string
  entry: string
  files: ContextFile[]
  scanned: number
  check?: string[]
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
export interface Repository extends Contract {
  folder?: string
  readOnly?: boolean
  observation?: string
  controls?: { label: string; identifiers: string[] }[]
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
  taskLimit?: number
  // Extras that are already chosen when the owner opens a new task.
  extras?: import('./layers.ts').Layer[]
  primaryId?: string
  primaryInstructions?: string
  linked?: Repository[]
  integration?: string[]
}
export interface Revision {
  id: string
  key: string
  branch: string
  base: string
  readOnly: boolean
  candidate?: string
  diff?: string
  verification?: import('./verification.ts').Verification
  checks?: string[]
  published?: boolean
}
export function repositories(p: Project): Repository[] {
  const {
    linked,
    primaryId,
    primaryInstructions,
    integration: _check,
    wildcard: _direction,
    ...main
  } = p
  return [
    {
      ...main,
      id: primaryId ?? p.id,
      instructions: linked?.length ? primaryInstructions : undefined,
    },
    ...(linked ?? []),
  ]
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
export function permitted(p: Project, pins?: { id: string }[]) {
  if (!p.linked?.length) return p.editable
  return repoNames(p).flatMap((r) =>
    r.readOnly || (pins && !pins.some((pin) => pin.id === r.id))
      ? []
      : r.editable.map((file) => r.key + '/' + file),
  )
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
  inspect?: boolean
  native?: boolean
  id: string
  name: string
  agents: PersonalAgent[]
  slots: number
  seen: number
  paused?: boolean
}
export const online = (m: Machine) => m.seen > Date.now() - 60000
export type ClaudeTest = {
  inspect?: boolean
  native?: boolean
  id: string
  deadline: number
  status: 'waiting' | 'generating' | 'passed' | 'failed'
  session?: string
  error?: string
}
export type ClaudeSession = {
  task: string
  id?: string
  stage:
    'investigate' | 'discover' | 'criteria' | 'build' | 'plan' | 'repair' | 'challenge' | 'visual'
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
export const goalLimit = 12_000
export const exploreGoalLimit = 400
export type SecondOpinion = {
  agent: 'Codex' | 'Claude Code'
  candidate: string
  screenshots: boolean
  finding: string
  check: string
  verdict: 'clear' | 'concern'
}

export function secondReviewer(run: Run) {
  if (run.autonomy) return
  if (run.provider === 'Claude Code' || run.provider === 'Claude Code Cloud') return 'Codex'
  if (run.provider === 'Codex' || run.provider === 'Codex Cloud' || run.provider === 'Cloud agent')
    return 'Claude Code'
}

export type Usage = {
  calls: number
  tokens?: number
  tokenReports?: number
  estimateUsd?: number
  costReports?: number
}
export interface Run {
  submissionId?: string
  invalidProposal?: boolean
  repositories?: Revision[]
  previewRepo?: string
  dependsOn?: string[]
  afterApproval?: string
  historyNote?: string
  evidenceRevision?: string
  refreshPending?: { approval: string; head: string; version?: string }
  refreshIssue?: string
  idea?: { id: string; session: string; file: string; quote: string; base: string }
  usage?: Usage
  startedAt?: number
  endedAt?: number
  memory?: string[]
  followup?: import('./memory.ts').Followup
  proof?: import('../server/proof.ts').OwnerProof
  saveRegression?: import('../server/proof.ts').Regression
  secondOpinion?: SecondOpinion
  screenshots?: boolean
  defect?: boolean
  evidence?: string
  // Extras chosen for this task. Missing on tasks that use the full workflow.
  layers?: import('./layers.ts').Layer[]
  effort?: 'standard' | 'high'
  autoEffort?: { risk?: string; recommended?: boolean; replanned?: boolean }
  investigated?: boolean
  native?: boolean
  agentCapture?: Scene
  sceneModule?: string
  workspaceUsage?: { commands: number; previews: number; failures: number }
  challenge?: { finding: string; check: string; verdict: 'clear' | 'concern' | 'unavailable' }
  delivered?: number
  decided?: number
  reviewMs?: number
  autonomy?: string
  discoveryFile?: string
  discovering?: boolean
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
  buildProfile?: Project
  waitFor?: string
  saved?: { source: string; sha: string }
  resume?: 'verification' | 'build'
  publicationFailures?: { time: number; error: string }[]

  repository?: boolean
  proposal?: import('./verification.ts').Proposal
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
  phase?: 'investigate' | 'preflight' | 'criteria' | 'plan' | 'repair' | 'challenge'
  feedback?: string
  // What the agent said when it finished without changing files, and the
  // exchanges that led to this run.
  answer?: string
  discussion?: { answer: string; reply: string }[]
  replyTo?: string
  region?: Region
  moment?: Moment
  // Keep the evidence layout with the run, even if the project later switches runners.
  recording?: { kind: Runner['kind']; seed?: number }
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
  capabilities?: import('../server/capabilities.ts').Capabilities
  scenes?: Record<string, Scene[]>
  memory?: Record<string, import('./memory.ts').MemoryBook>
  opinionAgents?: SecondOpinion['agent'][]
  pendingOpinions?: string[]
  refinementAvailable?: boolean
  autonomy?: import('../server/autonomy.ts').AutonomyState
  autonomyAvailable?: boolean
  autonomyConnection?: import('../server/autonomy.ts').Settings['connection']
  occupiedSlots?: number
  // New hosted jobs wait until this time while a deployment is in progress.
  updating?: number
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
// Keep an upper bound on the number of independent diffs to recheck after a merge.
export const reviewCapacity = 5
export const awaitingReview = (state: Pick<State, 'runs'>, project: string) =>
  state.runs.some((run) => run.project === project && run.status === 'review')
export function atReviewLimit(state: Pick<State, 'runs'>, project: string, replace?: string) {
  const reviews = state.runs.filter(
    (r) => r.project === project && (r.status === 'review' || busy(r)),
  )
  if (replace && reviews.some((r) => r.id === replace)) return false
  return reviews.length >= reviewCapacity
}
export const busy = (r: Run) =>
  queued(r) || r.status === 'publishing' || r.status === 'building' || r.status === 'verifying'
export function projectFull(state: Pick<State, 'runs'>, project: Project) {
  return (
    state.runs.filter((r) => r.project === project.id && busy(r) && !queued(r)).length >=
    (project.taskLimit ?? 2)
  )
}
// A stopped reply does not count, so the owner can answer again.
export const replied = (run: Run, runs: Run[]) =>
  runs.find((r) => r.replyTo === run.id && r.status !== 'cancelled')
export const openAnswer = (run: Run, runs: Run[]) =>
  run.status === 'answered' && !run.dismissed && !replied(run, runs)
export function blocksDecision(r: Run, action: string) {
  if (!busy(r) || r.waitFor) return false
  return exclusive(r) || (action !== 'reject' && (action !== 'approve' || queued(r)))
}
function exclusive(run: Run) {
  return !!(
    run.autonomy ||
    run.parent ||
    run.repositories ||
    run.status === 'publishing' ||
    run.status === 'publishQueued'
  )
}
export function canSubmit(state: Pick<State, 'runs'>, project: Project) {
  return !state.runs.some(
    (r) => r.project === project.id && busy(r) && (project.linked?.length || exclusive(r)),
  )
}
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
  (run.status === 'building' || !!run.phase) &&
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
  if (
    run.feedback &&
    run.parent &&
    !run.rerecord &&
    !run.visualRepair &&
    !run.retryOf &&
    !run.replyTo
  )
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
