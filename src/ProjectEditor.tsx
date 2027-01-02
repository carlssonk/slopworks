import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, ListChecks, LoaderCircle, ScanSearch } from 'lucide-react'
import { repositories, type Contract, type Inspection, type Project, type State } from './model'
import type { Membership } from '../server/links'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Scenario } from './Scenario'
import { RepositoryPicker } from './RepositoryPicker'
import { Modal } from './shared'
import { inspectRequest, request, useAction } from './request'

type Props = {
  state: State
  close: () => void
  saved: (project: Project) => Promise<void>
} & (
  | { kind: 'connect' }
  | { kind: 'project'; project: Project; manage?: () => void; disconnect: () => void }
  | { kind: 'repository'; owner: Project; version: string; project?: Project }
)
type Kind = 'static' | NonNullable<Contract['runner']>['kind']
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
  return parts.map((p) => (p.startsWith('"') ? (JSON.parse(p) as string) : p))
}
function runtime(p: Contract) {
  const runner = p.runner
  const web = runner?.kind === 'cli' ? undefined : runner?.web
  const steps = runner && runner.kind !== 'cli' ? runner.steps : []
  return {
    entry: p.entry,
    visible: p.visible,
    kind: runner?.kind ?? ('static' as const),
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
    repository: p.repository ?? false,
  }
}
type Draft = ReturnType<typeof draft>

function changeEntry(draft: Draft, before: Contract, after: Contract): Draft {
  const next = runtime(after)
  if (next.kind === 'static' || (next.kind === 'cli') !== (draft.kind === 'cli'))
    return { ...draft, ...next }
  // Keep owner commands, replacing only defaults that referenced the old entry.
  const prior = runtime(before)
  const { entry, visible, kind, steps, seed } = next
  return {
    ...draft,
    entry,
    visible,
    kind,
    steps,
    seed,
    check: draft.check === prior.check ? next.check : draft.check,
    command: draft.command === prior.command ? next.command : draft.command,
  }
}

function settings(d: Draft): Contract {
  const { name, entry, editable, kind } = d
  const profile: Contract = {
    name,
    entry,
    editable: d.repository ? [] : editable,
    repository: d.repository || undefined,
    visible: kind === 'cli' ? [] : d.visible,
  }
  if (kind === 'static') return profile
  const optional = (line: string) => (line.trim() ? args(line) : undefined)
  const hooks = { setup: optional(d.setup), check: optional(d.check) }
  if (kind === 'cli') profile.runner = { kind, ...hooks, command: args(d.command) }
  else {
    const web = d.useServer
      ? {
          build: optional(d.build),
          start: optional(d.start),
          port: Number(d.port),
          path: d.route,
        }
      : undefined
    const common = { ...hooks, steps: d.steps, web }
    profile.runner = kind === 'game' ? { ...common, kind, seed: d.seed } : { ...common, kind }
  }
  return profile
}
function selected(files: string[], path: string) {
  return files.includes(path) ? files.filter((f) => f !== path) : [...files, path]
}

export function ProjectEditor(props: Props) {
  const { state, close, saved } = props
  const project = props.kind === 'connect' ? undefined : props.project
  const owner = props.kind === 'repository' ? props.owner : undefined
  const [readOnly, setReadOnly] = useState(!!project?.readOnly)
  const [title, submitLabel] = {
    connect: ['Connect a project', 'Connect project'],
    project: ['Project settings', 'Save project'],
    repository: project
      ? ['Repository settings', 'Save repository']
      : ['Add repository', 'Add repository'],
  }[props.kind]
  const [path, setPath] = useState(project?.path ?? '')
  const [editor, setEditor] = useState<{ scan: Inspection; form: Draft }>()
  const { busy, label, error, setError, perform } = useAction()
  const [tested, setTested] = useState<string>()
  const [keep, setKeep] = useState(project?.regressions?.map((r) => r.source) ?? [])
  const [filter, setFilter] = useState('')
  const controller = useRef(new AbortController())
  const previous = owner
    ? undefined
    : state.disconnected?.find((p) =>
        state.cloud ? p.path.toLowerCase() === path.toLowerCase() : p.path === path,
      )
  function inspect(entry?: string) {
    return perform(async () => {
      const saved = project ?? previous
      const result: Inspection = await request('projects/inspect', {
        path,
        entry: entry ?? saved?.entry,
      })
      if (entry && editor && (result.base !== editor.scan.base || result.profile.entry !== entry))
        throw Error('The project changed. Inspect it again before switching files.')
      const form =
        entry && editor
          ? changeEntry(editor.form, editor.scan.profile, result.profile)
          : draft(saved ?? result.profile)
      setEditor({ scan: result, form })
      setTested(undefined)
      setFilter('')
    }, 'Inspecting repository')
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
      {label}…
    </span>
  )
  const warning = error && (
    <p role="alert" className="profile-error">
      {error}
    </p>
  )
  const disconnectButton = props.kind === 'project' && (
    <Button variant="ghost" size="sm" onClick={props.disconnect}>
      Disconnect
    </Button>
  )
  if (!editor)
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
              : 'Choose a clean local Git checkout on the branch you want to release to.'}{' '}
            You can review detected settings before saving. Nothing is written to the repository.
          </p>
          {state.cloud && !project ? (
            <RepositoryPicker state={state} disabled={busy} select={setPath} />
          ) : (
            <label>
              {state.cloud ? 'GitHub repository' : 'Repository path'}
              <Input
                autoFocus
                required
                value={path}
                disabled={!!project || busy}
                onChange={(e) => setPath(e.target.value)}
                placeholder={state.cloud ? 'owner/repository' : '/Users/you/dev/portfolio'}
              />
            </label>
          )}
          {warning}
          {disconnectButton}
          <div className="end">
            {spinner}
            <Button type="submit" disabled={busy || !path}>
              <ScanSearch />
              Inspect project
            </Button>
          </div>
        </form>
      </Modal>
    )
  const { scan, form: d } = editor
  const base = scan.base
  const detected = runtime(scan.profile)
  const customized = (Object.keys(detected) as (keyof typeof detected)[]).some(
    (key) => JSON.stringify(d[key]) !== JSON.stringify(detected[key]),
  )
  const patch = (update: Partial<Draft>) => {
    setEditor({ scan, form: { ...d, ...update } })
    setTested(undefined)
  }
  const eligible = new Set(scan.files.filter((f) => d.kind !== 'static' || /\.(css|html)$/.test(f)))
  const scanned = new Set(scan.files)
  const files = Array.from(new Set([...d.editable, ...eligible])).filter((f) =>
    f.toLowerCase().includes(filter.toLowerCase()),
  )
  return (
    <Modal title={props.kind === 'connect' ? 'Review project' : title} close={close}>
      <form
        className="profile-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void perform(async () => {
            const profile = settings(d)
            if ([...profile.editable, profile.entry].some((f) => !scanned.has(f)))
              throw new Error('Remove missing files or rescan this project.')
            const body = {
              profile,
              base,
              ...(project ? { keep } : {}),
            }
            const next: Project =
              props.kind === 'repository'
                ? await request('projects/' + props.owner.id + '/repositories', {
                    ...body,
                    action: 'save',
                    readOnly,
                    id: project?.id,
                    version: props.version,
                    path,
                  } satisfies Membership)
                : props.kind === 'project'
                  ? await request('projects/' + props.project.id + '/settings', body)
                  : await request('projects', { ...body, path })
            await saved(next)
          }, 'Saving')
        }}
      >
        <fieldset disabled={busy}>
          <div className="between wrap">
            <p className="min-w-0 break-all text-sm">
              {scan.path} · {scan.github?.branch ?? scan.releaseBranch} · {scan.base.slice(0, 7)}
            </p>
            {!project && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (state.cloud) setPath('')
                  setEditor(undefined)
                  setError('')
                }}
              >
                <ArrowLeft />
                Change
              </Button>
            )}
          </div>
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
          {props.kind === 'project' && props.manage && (
            <Button variant="outline" onClick={props.manage}>
              Manage repositories · {repositories(props.project).length}
            </Button>
          )}
          <p>
            Only review trusted code. Setup and verification can run project commands on both
            revisions before approval.
          </p>
          <details className="profile-group">
            <summary>
              <ChevronRight />
              Release scope{' '}
              <span>
                {d.repository
                  ? 'Repository'
                  : d.editable.length + (readOnly ? ' readable' : ' allowed')}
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

              {!readOnly && (
                <>
                  <div className="profile-files">
                    <label>
                      <input
                        type="checkbox"
                        checked={d.repository}
                        onChange={(e) => patch({ repository: e.target.checked })}
                      />
                      Allow eligible text files across the repository
                    </label>
                  </div>
                  <p>
                    {d.repository
                      ? 'Allows additions, edits and deletions. Hidden files, credentials, CI files and agent instructions are excluded.'
                      : 'Only edits to the selected files can be released.'}
                  </p>
                  {!d.repository && (
                    <>
                      <Input
                        aria-label="Filter files"
                        placeholder="Filter files"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      />
                      <div className="profile-files">
                        {files.map((file) => (
                          <label key={file}>
                            <input
                              type="checkbox"
                              checked={d.editable.includes(file)}
                              onChange={() => patch({ editable: selected(d.editable, file) })}
                            />
                            {file}
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </details>
          <RunnerFields state={state} form={d} detected={detected} patch={patch} />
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
          <div className="grid gap-2">
            <Button
              variant="outline"
              onClick={() =>
                void perform(async () => {
                  setTested(undefined)
                  const result = await inspectRequest(
                    'projects/test',
                    { path, profile: settings(d), base, keep },
                    controller.current.signal,
                    !!state.cloud,
                  )
                  setTested('Passed on ' + base.slice(0, 8) + ' · ' + result.checks.join(' · '))
                }, 'Testing setup')
              }
            >
              Test setup
            </Button>
            <p>Tests the original commit in isolation. The checkout stays unchanged.</p>
            {tested && <p role="status">{tested}</p>}
          </div>
          {(project || previous) && customized && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                patch(detected)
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
            <Button disabled={busy} type="submit">
              {submitLabel}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

function RunnerFields({
  state,
  form: d,
  detected,
  patch,
}: {
  state: State
  form: Draft
  detected: ReturnType<typeof runtime>
  patch: (update: Partial<Draft>) => void
}) {
  const terminal = d.kind === 'cli'
  const isBrowser = !terminal && d.kind !== 'static'
  const [location, isolation] =
    state.backend === 'Sandbox'
      ? ['in Cloudflare', 'Runs each version in a fresh container.']
      : state.cloud
        ? [
            'in GitHub Actions',
            'Runs commands in a fresh directory on the GitHub Actions runner with network access.',
          ]
        : [
            'locally',
            'Runs commands on this computer in a fresh temporary directory with network access.',
          ]
  function commandField(
    key: 'setup' | 'check' | 'command' | 'build' | 'start',
    label: string,
    placeholder?: string,
  ) {
    return (
      <label>
        {label} command (optional)
        <Input
          value={d[key]}
          placeholder={placeholder}
          onChange={(e) => patch({ [key]: e.target.value })}
        />
      </label>
    )
  }
  return (
    <>
      <p className="row gap-2 text-sm">
        <ListChecks size={17} aria-hidden />
        <span>{terminal && !d.command.trim() ? 'Code and command results' : checks[d.kind]}</span>
      </p>
      {d.kind === 'browser' && !d.steps.length && (
        <p>Captures start on the entry page. Add steps below to replay an interaction.</p>
      )}
      {d.kind !== 'game' && d.entry.endsWith('.html') && (
        <div className="profile-files">
          <label>
            <input
              type="checkbox"
              checked={terminal}
              onChange={(e) =>
                patch(
                  e.target.checked
                    ? { kind: 'cli', command: '', steps: [], visible: [], useServer: false }
                    : detected,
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
          open={d.useServer || !!d.setup || !!d.check || terminal || undefined}
        >
          <summary>
            <ChevronRight />
            Runtime commands
          </summary>
          <div>
            {terminal && (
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
                    Build and serve {location}
                  </label>
                </div>
                {d.useServer && (
                  <>
                    <p>
                      {isolation} Public npm or pnpm dependencies need a lockfile. Install scripts
                      are disabled. Use trusted projects only.
                    </p>
                    {commandField('build', 'Build', 'Auto · run the build script if present')}
                    {commandField('start', 'Server', 'Auto · serve dist, build or out')}
                    <p>
                      Leave both blank when migrating from plain HTML to Vite. A custom server must
                      listen on the port below. Slopworks sets PORT and HOST.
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
            <p>
              {isBrowser && d.useServer
                ? 'Setup runs after installation. Checks run after the build, before the server starts.'
                : 'Commands run in isolated copies, without network or shell expansion.'}{' '}
              Use double quotes around arguments with spaces.
            </p>
            {commandField('setup', 'Setup')}
            {commandField('check', 'Check')}
            {terminal && commandField('command', 'Terminal')}
          </div>
        </details>
      )}

      {isBrowser && (
        <Scenario steps={d.steps} game={d.kind === 'game'} change={(steps) => patch({ steps })} />
      )}
    </>
  )
}
