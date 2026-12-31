import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, ListChecks, LoaderCircle, ScanSearch } from 'lucide-react'
import type { Contract, Inspection, Project, State } from './model'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Scenario } from './Scenario'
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
    repository: p.repository ?? false,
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

function settings(d: Draft): Contract {
  const { name, entry, editable, kind } = d
  const profile: Contract = {
    name,
    entry,
    editable: d.repository ? [] : editable,
    ...(d.repository ? { repository: true } : {}),
    visible: kind === 'cli' ? [] : d.visible,
  }
  if (!name.trim() || (!d.repository && !editable.length))
    throw new Error('Choose a name and at least one file to allow.')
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
              : 'Choose a clean local Git checkout on the branch you want to release to.'}{' '}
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
    setForm({ ...d, ...update })
    setTested(undefined)
  }
  const eligible = new Set(scan.files.filter((f) => d.kind !== 'static' || /\.(css|html)$/.test(f)))
  const scanned = new Set(scan.files)
  const isBrowser = d.kind === 'game' || d.kind === 'browser'
  const files = Array.from(new Set([...d.editable, ...eligible])).filter((f) =>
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
              {scan.path} · {scan.github?.branch ?? scan.releaseBranch} · {scan.base.slice(0, 7)}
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
          <p className="row gap-2 text-sm">
            <ListChecks size={17} aria-hidden />
            <span>
              {d.kind === 'cli' && !d.command.trim() ? 'Code and command results' : checks[d.kind]}
            </span>
          </p>
          {d.kind === 'browser' && !d.steps.length && (
            <p>Captures start on the entry page. Add steps below to replay an interaction.</p>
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

          {isBrowser && (
            <Scenario
              steps={d.steps}
              game={d.kind === 'game'}
              change={(steps) => patch({ steps })}
            />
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
            <p>Tests the original commit in isolation. The checkout stays unchanged.</p>
            {tested?.draft === d && <p role="status">{tested.message}</p>}
          </div>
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
