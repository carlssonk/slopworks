import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, ListChecks, LoaderCircle, ScanSearch } from 'lucide-react'
import type { Contract, Inspection, Project, State } from './model'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Textarea } from './components/ui/textarea'
import { FindProjectFiles } from './ProjectContext'
import { RepositoryPicker } from './RepositoryPicker'
import { Modal } from './shared'
import { inspectRequest, request } from './request'

type Props = {
  state: State
  project?: Project
  close: () => void
  owner?: Project
  manage?: () => void
  disconnect?: () => void
  saved: (project: Project) => Promise<void>
}
type Kind = 'static' | 'browser' | 'game' | 'cli'
const checks: Record<Kind, string> = {
  static: 'Desktop and mobile screenshots',
  browser: 'Desktop and mobile browser checks',
  game: 'Host and guest game checks',
  cli: 'Terminal output and exit status',
}
export function command(args?: string[]) {
  return (args ?? []).map((a) => (/^[^"\\\s]+$/.test(a) ? a : JSON.stringify(a))).join(' ')
}
export function args(line: string) {
  const parts = line.match(/"(?:[^"\\]|\\.)*"|[^\s"]+/g) ?? []
  if (parts.join('').replace(/\s/g, '') !== line.replace(/\s/g, ''))
    throw new Error('Close double quotes in the command.')
  return parts.map((p): string => (p.startsWith('"') ? JSON.parse(p) : p))
}
function runtime(p: Contract) {
  const runner = p.runner
  const web = runner?.kind === 'cli' ? undefined : runner?.web
  const steps = runner && runner.kind !== 'cli' ? runner.steps : []
  return {
    entry: p.entry,
    visible: p.visible,
    kind: (runner?.kind ?? 'static') as Kind,
    steps,
    seed: runner?.kind === 'game' ? runner.seed : 1,
    command: command(runner?.kind === 'cli' ? runner.command : undefined),
    check: command(runner?.check),
    setup: command(runner?.setup),
    useServer: !!web,
    build: command(web?.build),
    start: command(web?.start),
    port: String(web?.port ?? 4173),
    route: web?.path ?? '/',
  }
}
function draft(p: Contract) {
  return {
    ...runtime(p),
    name: p.name,
    editable: p.editable,
    contextFiles: p.contextFiles ?? [],
    agentChecks: !!p.agentChecks,
    shareRuntime: !!p.shareRuntime,
    repository: p.repository ?? false,
    guidance: p.guidance ?? [],
    instructions: p.instructions ?? '',
    principles: p.wildcard?.principles.join('\n') ?? '',
    goals: p.wildcard?.goals.join('\n') ?? '',
  }
}
type Draft = ReturnType<typeof draft>

function changeEntry(draft: Draft, before: Contract, after: Contract): Draft {
  const prior = runtime(before)
  const next = runtime(after)
  // Retain approved commands when the runtime stays compatible. Replace
  // automatically generated commands that pointed to the previous entry.
  if (next.kind === 'static' || (next.kind === 'cli') !== (draft.kind === 'cli'))
    return { ...draft, ...next }
  return {
    ...draft,
    ...next,
    setup: draft.setup,
    check: draft.check === prior.check ? next.check : draft.check,
    command: draft.command === prior.command ? next.command : draft.command,
    useServer: draft.useServer,
    build: draft.build,
    start: draft.start,
    port: draft.port,
    route: draft.route,
  }
}

export function lines(text: string) {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
}
export type DirectionDraft = Pick<Draft, 'goals' | 'principles' | 'instructions'>
export function ProjectDirection({
  d,
  patch,
}: {
  d: DirectionDraft
  patch: (change: Partial<DirectionDraft>) => void
}) {
  return (
    <details className="profile-group">
      <summary>
        <ChevronRight />
        Goals and principles{' '}
        <span>
          {d.principles.trim() || d.goals.trim() || d.instructions.trim()
            ? 'Configured'
            : 'Optional'}
        </span>
      </summary>
      <div>
        <p>Shared across all tasks. Enter one goal or principle per line.</p>
        <label>
          Project goals
          <Textarea
            className="short"
            maxLength={2000}
            value={d.goals}
            onChange={(e) => patch({ goals: e.target.value })}
            placeholder="A new visitor can save their first item in three actions or fewer."
          />
        </label>
        <label>
          Design principles
          <Textarea
            className="short"
            maxLength={2000}
            value={d.principles}
            onChange={(e) => patch({ principles: e.target.value })}
            placeholder="Preserve what people typed when validation fails."
          />
        </label>
        <label>
          Project constraints
          <Textarea
            maxLength={4000}
            value={d.instructions}
            onChange={(e) => patch({ instructions: e.target.value })}
            placeholder="Keep the site usable offline. Support screens as narrow as 320px."
          />
        </label>
      </div>
    </details>
  )
}
function settings(d: Draft): Contract {
  const { name, entry, editable, guidance, instructions, kind } = d
  const principles = lines(d.principles),
    goals = lines(d.goals)
  if ([...principles, ...goals].some((line) => line.length > 400))
    throw Error('Use up to 400 characters per design principle or goal.')
  const profile: Contract = {
    ...(principles.length || goals.length ? { wildcard: { principles, goals } } : {}),
    name,
    entry,
    editable: d.repository ? [] : editable,
    agentChecks: d.agentChecks || undefined,
    shareRuntime: d.shareRuntime || undefined,
    contextFiles: d.contextFiles.length ? d.contextFiles : undefined,
    ...(d.repository ? { repository: true } : {}),
    guidance,
    instructions,
    visible: kind === 'cli' ? [] : d.visible,
  }
  if (!name.trim() || (!d.repository && !editable.length))
    throw new Error('Choose a name and at least one editable file.')
  if (kind !== 'cli' && !entry.endsWith('.html') && (kind === 'static' || !d.useServer))
    throw new Error('Choose a runnable HTML entry or configure an app server.')
  if (kind === 'static') {
    if (profile.editable.some((f) => !/\.(css|html)$/.test(f)))
      throw new Error('Static sites allow edits to HTML and CSS only.')
    return profile
  }
  const hooks = {
    setup: d.setup.trim() ? args(d.setup) : undefined,
    check: d.check.trim() ? args(d.check) : undefined,
  }
  if (kind === 'cli') {
    profile.runner = { kind, command: args(d.command), ...hooks }
  } else {
    const steps = d.steps
    if (
      d.useServer &&
      (!Number.isInteger(Number(d.port)) ||
        Number(d.port) < 1024 ||
        Number(d.port) > 65535 ||
        Number(d.port) === 8080)
    )
      throw new Error('Choose a port from 1024 to 65535, excluding 8080.')
    if (d.useServer && !/^\/(?!\/)[^\s\\?#]*$/.test(d.route))
      throw new Error('Enter a page path beginning with / and no query or fragment.')
    const web = d.useServer
      ? {
          build: d.build.trim() ? args(d.build) : undefined,
          start: d.start.trim() ? args(d.start) : undefined,
          port: Number(d.port),
          path: d.route,
        }
      : undefined
    profile.runner =
      kind === 'game'
        ? { kind, seed: d.seed, steps, web, ...hooks }
        : { kind, steps, web, ...hooks }
  }
  return profile
}
function selected(files: string[], path: string) {
  return files.includes(path) ? files.filter((f) => f !== path) : [...files, path]
}

export function ProjectEditor({ state, project, owner, manage, disconnect, close, saved }: Props) {
  const [taskLimit, setTaskLimit] = useState(project?.taskLimit ?? 2)
  const [readOnly, setReadOnly] = useState(!!project?.readOnly)
  const [initialVersion] = useState(owner?.version ?? owner?.id)
  const title = owner
    ? project
      ? 'Repository settings'
      : 'Add repository'
    : project
      ? 'Project settings'
      : 'Connect a project'
  const [path, setPath] = useState(project?.path ?? '')
  const [scan, setScan] = useState<Inspection>()
  const [form, setForm] = useState<Draft>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [tested, setTested] = useState<{ draft: Draft; message: string }>()
  const [keep, setKeep] = useState(project?.regressions?.map((r) => r.source) ?? [])
  const [previousFiles, setPreviousFiles] = useState<Pick<Draft, 'editable' | 'contextFiles'>>()
  const [filter, setFilter] = useState('')
  const controller = useRef(new AbortController())
  const previous = owner
    ? undefined
    : state.disconnected?.find((p) =>
        state.cloud ? p.path.toLowerCase() === path.toLowerCase() : p.path === path,
      )
  async function work(label: string, fn: () => Promise<void>) {
    setError('')
    setBusy(label)
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  async function inspect(entry?: string) {
    await work('Inspecting repository', async () => {
      const saved = project ?? previous
      const result: Inspection = await request('projects/inspect', {
        path,
        entry: entry ?? saved?.entry,
      })
      if (entry && scan && form) {
        if (result.base !== scan.base || result.profile.entry !== entry)
          throw Error('The project changed. Inspect it again before switching files.')
        setForm(changeEntry(form, scan.profile, result.profile))
      } else {
        setForm(draft(saved ?? result.profile))
      }
      setTested(undefined)
      setPreviousFiles(undefined)
      setFilter('')
      setScan(result)
    })
  }
  useEffect(() => {
    const abort = new AbortController()
    controller.current = abort
    if (project) void inspect()
    return () => abort.abort()
  }, [])
  const spinner = busy && (
    <span className="row text-sm" role="status">
      <LoaderCircle className="spin" size={16} />
      {busy}…
    </span>
  )
  const warning = error && (
    <p role="alert" className="profile-error">
      {error}
    </p>
  )
  const disconnectButton = disconnect && !project?.linked?.length && (
    <Button variant="ghost" size="sm" onClick={disconnect}>
      Disconnect
    </Button>
  )
  if (!scan || !form)
    return (
      <Modal title={title} close={close}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (path && !busy) void inspect()
          }}
        >
          <p>
            {state.cloud
              ? 'Slopworks reads the default branch.'
              : 'Choose a trusted, clean local Git checkout.'}{' '}
            You can review detected settings before saving. Nothing is written to the repository.
          </p>
          {state.cloud && !project ? (
            <RepositoryPicker state={state} disabled={!!busy} select={setPath} />
          ) : (
            <label>
              {state.cloud ? 'GitHub repository' : 'Repository path'}
              <Input
                autoFocus
                required
                value={path}
                disabled={!!project || !!busy}
                onChange={(e) => setPath(e.target.value)}
                placeholder={state.cloud ? 'owner/repository' : '/Users/you/dev/portfolio'}
              />
            </label>
          )}
          {warning}
          {disconnectButton}
          <div className="end">
            {spinner}
            <Button type="submit" disabled={!!busy || !path}>
              <ScanSearch />
              Inspect project
            </Button>
          </div>
        </form>
      </Modal>
    )
  const d = form
  const base = scan.base
  const detected = runtime(scan.profile)
  const customized = (Object.keys(detected) as (keyof typeof detected)[]).some(
    (key) => JSON.stringify(d[key]) !== JSON.stringify(detected[key]),
  )
  const patch = (update: Partial<Draft>) => {
    if (update.editable || update.contextFiles || update.kind) setPreviousFiles(undefined)
    setForm({ ...d, ...update })
  }
  const eligible = new Set(scan.files.filter((f) => d.kind !== 'static' || /\.(css|html)$/.test(f)))
  const scanned = new Set(scan.files)
  const edits = new Set(d.editable)
  const eligibleCount = d.editable.filter((f) => eligible.has(f)).length
  const allSelected =
    eligible.size > 0 && edits.size === eligible.size && eligibleCount === eligible.size
  function selectAll() {
    setPreviousFiles({ editable: d.editable, contextFiles: d.contextFiles })
    setFilter('')
    setForm({
      ...d,
      editable: [...eligible],
      contextFiles: d.contextFiles.filter((f) => !eligible.has(f)),
    })
  }
  const isBrowser = d.kind === 'game' || d.kind === 'browser'
  const files = Array.from(new Set([...d.editable, ...d.contextFiles, ...scan.files])).filter((f) =>
    f.toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <Modal title={owner || project ? title : 'Review project'} close={close}>
      <form
        className="profile-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void work('Saving', async () => {
            const profile = settings(d)
            if ([...profile.editable, profile.entry].some((f) => !scanned.has(f)))
              throw new Error('Remove missing files or rescan this project.')
            const body = {
              profile,
              base,
              ...(project ? { keep } : {}),
              ...(project && !owner ? { taskLimit } : {}),
            }
            const next = owner
              ? await request('projects/' + owner.id + '/repositories', {
                  ...body,
                  action: 'save',
                  readOnly,
                  id: project?.id,
                  version: initialVersion,
                  path,
                })
              : project
                ? await request('projects/' + project.id + '/settings', body)
                : await request('projects', { ...body, path })
            await saved(next)
          })
        }}
      >
        <fieldset disabled={!!busy}>
          <div className="between wrap">
            <p className="min-w-0 break-all text-sm">
              {scan.path} · {scan.base.slice(0, 7)}
            </p>
            {!project && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (state.cloud) setPath('')
                  setScan(undefined)
                  setError('')
                }}
              >
                <ArrowLeft />
                Change
              </Button>
            )}
          </div>
          {project && !owner && (
            <label>
              Parallel tasks
              <NativeSelect
                aria-label="Parallel tasks"
                value={taskLimit}
                onChange={(e) => setTaskLimit(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
              <span className="profile-note">
                Runner capacity also applies. Queued and running tasks keep their original build
                settings.
              </span>
            </label>
          )}
          {previous && (
            <p className="profile-note">
              Reconnecting with your saved settings. Review them against the latest scan.
            </p>
          )}
          {scan.note && <p className="profile-note">{scan.note}</p>}
          {owner ? (
            <label>
              Access in {owner.name}
              <NativeSelect
                value={readOnly ? 'read' : 'write'}
                onChange={(e) => setReadOnly(e.target.value === 'read')}
              >
                <option value="write">Read &amp; write</option>
                <option value="read">Read only</option>
              </NativeSelect>
            </label>
          ) : (
            <label>
              Project name
              <Input
                required
                maxLength={64}
                value={d.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
          )}
          {manage && (
            <Button variant="outline" onClick={manage}>
              Manage repositories · {1 + (project?.linked?.length ?? 0)}
            </Button>
          )}
          {project?.linked?.length && !owner ? (
            <p>
              Files and runtime below apply to {project.path.split('/').pop()}. Open Manage
              repositories for all sources.
            </p>
          ) : null}
          {!state.preview && (
            <p>
              Connect only trusted projects. Native agents can run commands without approval during
              planning, discovery and builds. They can access the runner’s files and network.
            </p>
          )}
          <details className="profile-group">
            <summary>
              <ChevronRight />
              Files and permissions{' '}
              <span>
                {d.repository
                  ? 'Repository'
                  : d.editable.length + (readOnly ? ' readable' : ' editable')}
              </span>
            </summary>
            <div>
              <label>
                Entry file
                <NativeSelect value={d.entry} onChange={(e) => void inspect(e.target.value)}>
                  {Array.from(new Set([d.entry, ...scan.files])).map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </NativeSelect>
              </label>
              {scan.files.length > 1 && (
                <p>
                  Switching the entry file updates the suggested runtime. Review any runtime
                  commands before saving.
                </p>
              )}
              {!state.preview && !owner && !project?.linked?.length && (
                <>
                  <div className="profile-files">
                    <label>
                      <input
                        type="checkbox"
                        checked={d.repository}
                        onChange={(e) =>
                          patch({
                            repository: e.target.checked,
                            editable: d.editable.length ? d.editable : scan.profile.editable,
                          })
                        }
                      />
                      Full repository access required
                    </label>
                  </div>
                  <p>
                    Require a builder that can work in a full Git checkout. Native builders already
                    receive the whole repository.
                  </p>
                </>
              )}
              {!d.repository && (
                <div className="grid gap-2">
                  <div className="between wrap">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-9 whitespace-normal"
                      disabled={!eligible.size || allSelected}
                      onClick={selectAll}
                    >
                      {readOnly
                        ? 'Allow read access to all files'
                        : 'Allow read & write to all files'}
                    </Button>
                    {previousFiles ? (
                      <Button variant="ghost" size="sm" onClick={() => patch(previousFiles)}>
                        Undo
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Clear selection"
                        disabled={!edits.size}
                        onClick={() => patch({ editable: [] })}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                  <p aria-live="polite">
                    {eligibleCount} of {eligible.size} eligible{' '}
                    {d.kind === 'static' ? 'HTML and CSS ' : 'source '}files selected.
                    {filter &&
                      !allSelected &&
                      ' Selecting all includes files hidden by this filter.'}
                    {d.contextFiles.some((f) => eligible.has(f)) &&
                      ' Selecting all makes eligible read-only sources editable.'}
                    {allSelected && ' Review the list for secrets before saving.'}
                    {!!d.guidance.length &&
                      ' File-based adapters receive guidance as read-only context.'}
                  </p>
                </div>
              )}
              {!state.preview && !d.repository && (
                <FindProjectFiles
                  hosted={!!state.cloud}
                  key={JSON.stringify([base, d.entry, d.kind])}
                  path={scan.path}
                  base={base}
                  entry={d.entry}
                  staticSite={d.kind === 'static'}
                  readOnly={d.contextFiles}
                  apply={(editable, contextFiles) => {
                    setFilter('')
                    patch({ editable, contextFiles })
                  }}
                />
              )}
              {!d.repository && (
                <>
                  <p>
                    These selections guide planning and limit file-based adapters. Native builders
                    can read and change the entire repository.
                  </p>
                  {scan.files.length > 10 && (
                    <Input
                      placeholder="Filter files"
                      aria-label="Filter files"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    />
                  )}
                  <div className="profile-files">
                    {files.map((f) => (
                      <label key={f}>
                        <input
                          type="checkbox"
                          checked={edits.has(f)}
                          disabled={!edits.has(f) && !eligible.has(f)}
                          onChange={() =>
                            patch({
                              editable: selected(d.editable, f),
                              contextFiles: d.contextFiles.filter((file) => file !== f),
                            })
                          }
                        />
                        {f}
                        {!scanned.has(f)
                          ? ' (missing)'
                          : !eligible.has(f) && ' (unavailable for static sites)'}
                      </label>
                    ))}
                  </div>
                </>
              )}
              {!state.preview && !d.repository && (
                <details>
                  <summary>Read-only sources · {d.contextFiles.length} selected</summary>
                  <p>
                    Share excerpts of dependencies and tests with the builder and prompt assistant.
                    Up to 64 files, ranked by relevance. Exclude secrets.
                  </p>
                  <div className="profile-files">
                    {files
                      .filter((f) => !edits.has(f))
                      .map((f) => (
                        <label key={f}>
                          <input
                            type="checkbox"
                            checked={d.contextFiles.includes(f)}
                            disabled={d.contextFiles.length >= 64 && !d.contextFiles.includes(f)}
                            onChange={() => patch({ contextFiles: selected(d.contextFiles, f) })}
                          />
                          {f}
                          {!scanned.has(f) && ' (missing)'}
                        </label>
                      ))}
                    {!files.some((f) => !edits.has(f)) && <p>No other files in this selection.</p>}
                  </div>
                </details>
              )}
              {!state.preview && (
                <>
                  {!owner && !project?.linked?.length && (
                    <>
                      <div className="profile-files">
                        <label>
                          <input
                            type="checkbox"
                            checked={d.agentChecks}
                            onChange={(e) => patch({ agentChecks: e.target.checked })}
                          />
                          Allow one agent-proposed offline command
                        </label>
                      </div>
                      <p>
                        Run it independently in separate copies of the tracked files, without
                        network access or credentials. The review shows the command, exit code and
                        output excerpt.
                      </p>
                    </>
                  )}
                  <div className="profile-files">
                    <label>
                      <input
                        type="checkbox"
                        checked={d.shareRuntime}
                        onChange={(e) => patch({ shareRuntime: e.target.checked })}
                      />
                      Show the running app to the agent
                    </label>
                  </div>
                  <p>
                    Run project commands and the saved scenario before each refinement and standard
                    build. Share rendered text and controls or terminal output, which can include
                    data outside the selected files. Use synthetic data.
                  </p>
                </>
              )}
              {!!(scan.guides.length || d.guidance.length) && (
                <>
                  <strong>Read-only guidance</strong>
                  <div className="profile-files">
                    {Array.from(new Set([...scan.guides, ...d.guidance])).map((f) => (
                      <label key={f}>
                        <input
                          type="checkbox"
                          checked={d.guidance.includes(f)}
                          onChange={() => patch({ guidance: selected(d.guidance, f) })}
                        />
                        {f}
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          </details>
          <p className="profile-hint">
            {d.repository
              ? 'Repository workspace required'
              : allSelected
                ? readOnly
                  ? 'All eligible files · Read only'
                  : 'All eligible files · Read & write'
                : edits.size > 12
                  ? edits.size + ' editable files'
                  : d.editable.join(', ') || 'No editable files'}
            {d.guidance.length ? ' · Read-only ' + d.guidance.join(', ') : ''}
          </p>
          {owner ? (
            <label>
              Repository instructions
              <Textarea
                maxLength={4000}
                value={d.instructions}
                onChange={(e) => patch({ instructions: e.target.value })}
              />
            </label>
          ) : (
            <ProjectDirection d={d} patch={patch} />
          )}
          <p className="row gap-2 text-sm">
            <ListChecks size={17} aria-hidden />
            <span>
              {d.kind === 'cli' && !d.command.trim() ? 'Code and command results' : checks[d.kind]}
            </span>
          </p>
          {d.kind === 'browser' && !d.steps.length && (
            <p>
              Captures start on the entry page. Describe how to reach a specific screen in your
              task.
            </p>
          )}
          {d.kind !== 'game' && d.entry.endsWith('.html') && (
            <div className="profile-files">
              <label>
                <input
                  type="checkbox"
                  checked={d.kind === 'cli'}
                  onChange={(e) =>
                    patch(
                      e.target.checked
                        ? { kind: 'cli', command: '', steps: [], visible: [], useServer: false }
                        : runtime(scan.profile),
                    )
                  }
                />
                Review code and commands without browser captures
              </label>
            </div>
          )}
          {d.kind !== 'static' && (
            <details
              className="profile-group"
              open={d.useServer || !!d.setup || !!d.check || d.kind === 'cli' || undefined}
            >
              <summary>
                <ChevronRight />
                Runtime commands
              </summary>
              <div>
                {d.kind === 'cli' && (
                  <p>
                    Leave the terminal command empty for a diff and any configured check results. No
                    browser is required.
                  </p>
                )}
                {isBrowser && (
                  <>
                    <div className="profile-files">
                      <label>
                        <input
                          type="checkbox"
                          checked={d.useServer}
                          onChange={(e) => patch({ useServer: e.target.checked })}
                        />
                        {state.backend === 'Sandbox'
                          ? 'Build and serve in Cloudflare'
                          : state.cloud
                            ? 'Build and serve in GitHub Actions'
                            : 'Build and serve locally'}
                      </label>
                    </div>
                    {d.useServer && (
                      <>
                        <p>
                          {state.backend === 'Sandbox'
                            ? 'Runs each version in a fresh container.'
                            : state.cloud
                              ? 'Runs commands in a fresh directory on the GitHub Actions runner with network access.'
                              : 'Runs commands on this computer in a fresh temporary directory with network access.'}{' '}
                          Public npm or pnpm dependencies need a lockfile. Install scripts are
                          disabled. Use trusted projects only.
                        </p>
                        <label>
                          Build command (optional)
                          <Input
                            value={d.build}
                            placeholder="Auto · run the build script if present"
                            onChange={(e) => patch({ build: e.target.value })}
                          />
                        </label>
                        <label>
                          Server command (optional)
                          <Input
                            value={d.start}
                            placeholder="Auto · serve dist, build or out"
                            onChange={(e) => patch({ start: e.target.value })}
                          />
                        </label>
                        <p>
                          Leave both blank when migrating from plain HTML to Vite. A custom server
                          must listen on the port below. Slopworks sets PORT and HOST.
                        </p>
                        <div className="grid grid-cols-2 gap-3">
                          <label>
                            Server port
                            <Input
                              type="number"
                              min={1024}
                              max={65535}
                              value={d.port}
                              required
                              onChange={(e) => patch({ port: e.target.value })}
                            />
                          </label>
                          <label>
                            Page path
                            <Input
                              required
                              value={d.route}
                              onChange={(e) => patch({ route: e.target.value })}
                            />
                          </label>
                        </div>
                      </>
                    )}
                  </>
                )}
                {
                  <>
                    <p>
                      {isBrowser && d.useServer
                        ? 'Setup runs after installation. Checks run after the build, before the server starts.'
                        : 'Commands run in isolated copies, without network or shell expansion.'}{' '}
                      Use double quotes around arguments with spaces.
                    </p>
                    {(
                      [
                        'setup',
                        'check',
                        ...(d.kind === 'cli' ? (['command'] as const) : []),
                      ] as const
                    ).map((key) => (
                      <label key={key}>
                        {key === 'command'
                          ? 'Terminal command (optional)'
                          : key === 'setup'
                            ? 'Setup command (optional)'
                            : 'Check command (optional)'}
                        <Input value={d[key]} onChange={(e) => patch({ [key]: e.target.value })} />
                      </label>
                    ))}
                  </>
                }
              </div>
            </details>
          )}
          {!!project?.regressions?.length && (
            <div className="profile-files">
              <strong>Saved regression checks</strong>
              <p>Clear a check and save to remove it.</p>
              {project.regressions.map((r) => (
                <label key={r.source}>
                  <input
                    type="checkbox"
                    checked={keep.includes(r.source)}
                    onChange={() => {
                      setKeep(selected(keep, r.source))
                      setTested(undefined)
                    }}
                  />
                  {r.label}
                </label>
              ))}
            </div>
          )}
          {!state.preview && (
            <div className="grid gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  void work('Testing setup', async () => {
                    setTested(undefined)
                    const result = await inspectRequest(
                      'projects/test',
                      { path, profile: settings(d), base, keep },
                      controller.current.signal,
                      !!state.cloud,
                    )
                    setTested({
                      draft: d,
                      message: 'Passed on ' + base.slice(0, 8) + ' · ' + result.checks.join(' · '),
                    })
                  })
                }
              >
                Test setup
              </Button>
              <p>Tests the original commit in isolation. No model calls or repository changes.</p>
              {tested?.draft === d && <p role="status">{tested.message}</p>}
            </div>
          )}
          {(project || previous) && customized && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                patch(detected)
                setTested(undefined)
                setError('')
              }}
            >
              <ScanSearch />
              Restore runtime defaults
            </Button>
          )}
          {disconnectButton}
        </fieldset>
        <div className="profile-actions">
          {warning}
          <div className="end">
            {spinner}
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!!busy} type="submit">
              {owner
                ? project
                  ? 'Save repository'
                  : 'Add repository'
                : project
                  ? 'Save project'
                  : 'Connect project'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
