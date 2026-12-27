import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, LoaderCircle, Plus, ScanSearch, Sparkles, X } from 'lucide-react'
import type { Contract, Inspection, Project, Role, State, Step } from './model'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { NativeSelect } from './components/ui/native-select'
import { Textarea } from './components/ui/textarea'
import { RepositoryPicker } from './RepositoryPicker'
import { Modal } from './shared'
import { request } from './request'

type Props = {
  state: State
  project?: Project
  close: () => void
  saved: () => Promise<void>
}
type Kind = 'static' | 'browser' | 'game' | 'cli'
type Action = 'fill' | 'click' | 'text' | 'visible' | 'press'
type Row = { action: Action; selector: string; value: string; role: Role }
const modes: Record<Kind, string> = {
  static: 'Static site',
  browser: 'Browser app',
  game: 'Two-player game',
  cli: 'Terminal',
}
const actions: Record<Action, string> = {
  click: 'Click',
  fill: 'Fill',
  press: 'Press key',
  text: 'Expect text',
  visible: 'Expect visible',
}
function command(args?: string[]) {
  return (args ?? []).map((a) => (/^[^"\\\s]+$/.test(a) ? a : JSON.stringify(a))).join(' ')
}
function args(line: string) {
  const parts = line.match(/"(?:[^"\\]|\\.)*"|[^\s"]+/g) ?? []
  if (parts.join('').replace(/\s/g, '') !== line.replace(/\s/g, ''))
    throw new Error('Close double quotes in the command.')
  return parts.map((p): string => (p.startsWith('"') ? JSON.parse(p) : p))
}
function draft(p: Contract) {
  const runner = p.runner
  const web = runner?.kind === 'cli' ? undefined : runner?.web
  const steps: Row[] = (runner && runner.kind !== 'cli' ? runner.steps : []).map((s) => {
    const action = Object.keys(actions).find((a) => a in s) as Action
    return {
      action,
      selector: String(s[action as keyof Step]),
      role: s.role ?? 'host',
      value: 'value' in s ? s.value : '',
    }
  })
  return {
    name: p.name,
    entry: p.entry,
    editable: p.editable,
    repository: p.repository ?? false,
    guidance: p.guidance ?? [],
    instructions: p.instructions ?? '',
    visible: p.visible.join('\n'),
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
type Draft = ReturnType<typeof draft>
function settings(d: Draft): Contract {
  const { name, entry, editable, guidance, instructions, kind } = d
  const profile: Contract = {
    name,
    entry,
    editable: d.repository ? [] : editable,
    ...(d.repository ? { repository: true } : {}),
    guidance,
    instructions,
    visible:
      kind === 'cli'
        ? []
        : d.visible
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
  }
  if (!name.trim() || (!d.repository && (!editable.length || editable.length > 12)))
    throw new Error('Choose a name and 1–12 editable files.')
  if (
    kind !== 'cli' &&
    ((!entry.endsWith('.html') && (kind === 'static' || !d.useServer)) || !profile.visible.length)
  )
    throw new Error('Choose visible elements and an HTML entry or app server.')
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
    if (!d.command.trim()) throw new Error('Enter the terminal command to demonstrate.')
    profile.runner = { kind, command: args(d.command), ...hooks }
  } else {
    if (!d.steps.length || d.steps.some((s) => !s.selector.trim()))
      throw new Error('Fill in the verification steps.')
    const steps = d.steps.map(
      ({ action, selector, role, value }) =>
        ({
          [action]: selector,
          ...(action === 'fill' ? { value } : {}),
          ...(kind === 'game' ? { role } : {}),
        }) as Step,
    )
    if (
      kind === 'game' &&
      !['host', 'guest'].every((r) =>
        steps.some((s) => s.role === r && ('text' in s || 'visible' in s)),
      )
    )
      throw new Error('Add a visibility or text check for each player.')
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

export function ProjectEditor({ state, project, close, saved }: Props) {
  const [path, setPath] = useState(project?.path ?? '')
  const [scan, setScan] = useState<Inspection>()
  const [form, setForm] = useState<Draft>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [suggested, setSuggested] = useState(false)
  const checks = useRef<HTMLDetailsElement>(null)
  const controller = useRef(new AbortController())
  const previous = state.disconnected?.find((p) =>
    state.cloud ? p.path.toLowerCase() === path.toLowerCase() : p.path === path,
  )
  const agent = state.cloud
    ? state.target?.machine !== 'routine'
      ? state.target?.agent
      : undefined
    : state.agent === 'External agent'
      ? undefined
      : (state.localAgent ?? 'Codex')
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
  async function inspect() {
    await work('Inspecting repository', async () => {
      const result: Inspection = await request('projects/inspect', { path })
      setScan(result)
      setForm(draft(project ?? previous ?? result.profile))
      setSuggested(false)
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
  if (!scan || !form)
    return (
      <Modal title={project ? 'Project settings' : 'Connect a project'} close={close}>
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
  const patch = (update: Partial<Draft>) => setForm({ ...d, ...update })
  const step = (index: number, change: Partial<Row>) =>
    patch({ steps: d.steps.map((row, i) => (i === index ? { ...row, ...change } : row)) })
  const isBrowser = d.kind === 'game' || d.kind === 'browser'
  const files = Array.from(new Set([...d.editable, ...scan.files])).filter((f) =>
    f.toLowerCase().includes(filter.toLowerCase()),
  )
  function mode(kind: Kind) {
    const steps = d.steps.length
      ? d.steps
      : [{ action: 'visible' as const, selector: 'body', role: 'host' as const, value: '' }]
    patch({
      kind,
      visible: d.visible || 'body',
      steps:
        kind === 'game' && !steps.some((r) => r.role === 'guest')
          ? [...steps, { action: 'visible', selector: 'body', role: 'guest', value: '' }]
          : steps,
    })
  }
  function suggest() {
    const signal = controller.current.signal
    void work('Asking ' + agent, async () => {
      const { name, entry, editable, guidance, instructions } = d
      const profile =
        d.kind === 'cli' && !d.command.trim()
          ? { name, entry, editable, guidance, instructions, visible: [] }
          : settings(d)
      let reply = await request('projects/suggest', { path, profile, base }, signal)
      if (reply.id) {
        const id = reply.id
        while (!reply.checks) {
          await new Promise((resolve) => setTimeout(resolve, 2000))
          signal.throwIfAborted()
          reply = await request('projects/suggest/' + id, undefined, signal)
        }
      }
      const updated = draft({ ...profile, runner: undefined, ...reply.checks })
      if (d.useServer && ['browser', 'game'].includes(updated.kind))
        Object.assign(updated, {
          useServer: true,
          build: d.build,
          start: d.start,
          port: d.port,
          route: d.route,
        })
      settings(updated)
      setForm(updated)
      setSuggested(true)
      if (checks.current) {
        checks.current.open = true
        checks.current.scrollIntoView({ block: 'start' })
      }
    })
  }
  return (
    <Modal title={project ? 'Project settings' : 'Review project'} close={close}>
      <form
        className="profile-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void work('Saving', async () => {
            const profile = settings(d)
            if ([...profile.editable, profile.entry].some((f) => !scan.files.includes(f)))
              throw new Error('Remove missing files or rescan this project.')
            const body = { profile, base }
            if (project) await request('projects/' + project.id + '/settings', body)
            else await request('projects', { ...body, path })
            await saved()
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
          {previous && (
            <p className="profile-note">
              Reconnecting with your saved settings. Review them against the latest scan.
            </p>
          )}
          {scan.note && <p className="profile-note">{scan.note}</p>}
          <div className="profile-pair">
            <label>
              Project name
              <Input
                required
                maxLength={64}
                value={d.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              Proof type
              <NativeSelect value={d.kind} onChange={(e) => mode(e.target.value as Kind)}>
                {Object.entries(modes).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
          <label>
            Custom instructions
            <Textarea
              maxLength={4000}
              value={d.instructions}
              onChange={(e) => patch({ instructions: e.target.value })}
              placeholder="Keep the design minimal. Show a new entry being added on mobile and desktop."
            />
          </label>
          <p className="profile-hint">
            Shared with the builder on every objective. Use checks for requirements that must pass.
          </p>
          <details className="profile-group">
            <summary>
              <ChevronRight />
              Files and permissions{' '}
              <span>{d.repository ? 'Repository' : d.editable.length + ' editable'}</span>
            </summary>
            <div>
              <label>
                Entry file
                <NativeSelect value={d.entry} onChange={(e) => patch({ entry: e.target.value })}>
                  {Array.from(new Set([d.entry, ...scan.files])).map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </NativeSelect>
              </label>
              {state.cloud && !state.preview && (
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
                      Full repository access
                    </label>
                  </div>
                  <p>
                    Claude Code Cloud can read a tracked snapshot, install dependencies, run project
                    code and add or delete text files. Use trusted projects only. Known sensitive
                    paths are excluded, but secrets in source files can still be shared.
                  </p>
                  {d.repository && (
                    <p>
                      Update the scheduled task instructions in Agents first. Use a dedicated Claude
                      environment without other credentials.{' '}
                      {d.kind === 'static' && 'Static sites allow HTML and CSS changes only.'}
                    </p>
                  )}
                </>
              )}
              {!d.repository && (
                <>
                  <p>Only selected files can be edited. The agent receives their contents.</p>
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
                          checked={d.editable.includes(f)}
                          disabled={d.editable.length >= 12 && !d.editable.includes(f)}
                          onChange={() => patch({ editable: selected(d.editable, f) })}
                        />
                        {f}
                        {!scan.files.includes(f) && ' (missing)'}
                      </label>
                    ))}
                  </div>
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
              ? 'Full repository access · Claude Code Cloud'
              : d.editable.join(', ') || 'No editable files'}
            {d.guidance.length ? ' · Read-only ' + d.guidance.join(', ') : ''}
          </p>
          <details
            className="profile-group"
            ref={checks}
            open={
              d.useServer || !!d.setup || !!d.check || d.kind === 'cli' || suggested || undefined
            }
          >
            <summary>
              <ChevronRight />
              Verification checks{' '}
              <span>
                {isBrowser
                  ? d.steps.length + ' steps'
                  : d.kind === 'cli'
                    ? 'Terminal'
                    : 'Screenshots'}
              </span>
            </summary>
            <div>
              {suggested && (
                <p className="profile-note">
                  Agent suggestion · Review the commands and steps before saving.
                </p>
              )}
              {isBrowser && state.backend === 'Sandbox' && (
                <>
                  <div className="profile-files">
                    <label>
                      <input
                        type="checkbox"
                        checked={d.useServer}
                        onChange={(e) => patch({ useServer: e.target.checked })}
                      />
                      Build and serve in Cloudflare
                    </label>
                  </div>
                  {d.useServer && (
                    <>
                      <p>
                        Runs each version in a fresh container. Public npm or pnpm dependencies need
                        a lockfile. Install scripts are disabled. Use trusted projects only.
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
              {d.kind !== 'cli' && (
                <label>
                  Required visible elements
                  <Textarea
                    className="short"
                    value={d.visible}
                    onChange={(e) => patch({ visible: e.target.value })}
                    placeholder="One selector per line"
                  />
                </label>
              )}
              {d.kind === 'game' && (
                <label>
                  Game seed
                  <Input
                    type="number"
                    min={0}
                    required
                    value={d.seed}
                    onChange={(e) => patch({ seed: Number(e.target.value) })}
                  />
                </label>
              )}
              {isBrowser && (
                <>
                  <p>
                    Run these steps on both versions. Use a unique selector for clicks and fills.
                  </p>
                  {d.steps.map((row, i) => (
                    <div className="profile-step" key={i}>
                      <div className="row">
                        <strong>{i + 1}</strong>
                        {d.kind === 'game' && (
                          <NativeSelect
                            aria-label={'Player ' + (i + 1)}
                            value={row.role}
                            onChange={(e) => step(i, { role: e.target.value as Role })}
                          >
                            <option value="host">Host</option>
                            <option value="guest">Guest</option>
                          </NativeSelect>
                        )}
                        <NativeSelect
                          aria-label={'Action ' + (i + 1)}
                          value={row.action}
                          onChange={(e) => step(i, { action: e.target.value as Action })}
                        >
                          {Object.entries(actions).map(([v, n]) => (
                            <option key={v} value={v}>
                              {n}
                            </option>
                          ))}
                        </NativeSelect>
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={'Remove step ' + (i + 1)}
                          onClick={() => patch({ steps: d.steps.filter((_, idx) => idx !== i) })}
                        >
                          <X />
                        </Button>
                      </div>
                      <Input
                        aria-label={'Step ' + (i + 1)}
                        value={row.selector}
                        placeholder={
                          row.action === 'text'
                            ? 'Expected text'
                            : row.action === 'press'
                              ? 'Key'
                              : 'Selector'
                        }
                        onChange={(e) => step(i, { selector: e.target.value })}
                      />
                      {row.action === 'fill' && (
                        <Input
                          aria-label={'Fill value ' + (i + 1)}
                          value={row.value}
                          placeholder="Value"
                          onChange={(e) => step(i, { value: e.target.value })}
                        />
                      )}
                    </div>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={d.steps.length >= 32}
                    onClick={() =>
                      patch({
                        steps: [
                          ...d.steps,
                          { role: 'host', action: 'click', selector: '', value: '' },
                        ],
                      })
                    }
                  >
                    <Plus />
                    Add step
                  </Button>
                </>
              )}
              {d.kind !== 'static' && (
                <>
                  <p>
                    {isBrowser && d.useServer
                      ? 'Setup runs after installation. Checks run after the build, before the server starts.'
                      : 'Commands run in isolated copies, without network or shell expansion.'}{' '}
                    Use double quotes around arguments with spaces.
                  </p>
                  {(
                    ['setup', 'check', ...(d.kind === 'cli' ? (['command'] as const) : [])] as const
                  ).map((key) => (
                    <label key={key}>
                      {key === 'command'
                        ? 'Terminal command'
                        : key === 'setup'
                          ? 'Setup command (optional)'
                          : 'Check command (optional)'}
                      <Input value={d[key]} onChange={(e) => patch({ [key]: e.target.value })} />
                    </label>
                  ))}
                </>
              )}
            </div>
          </details>
          {agent && (
            <>
              <div className="row wrap">
                <Button size="sm" variant="outline" onClick={suggest}>
                  <Sparkles />
                  Suggest checks
                </Button>
                <span className="text-sm">{agent}</span>
              </div>
              <p className="profile-hint">
                Optional. Shares the draft, file names, entry and package excerpts, and selected
                guidance with your agent. Uses your plan.
              </p>
            </>
          )}
          {(project || previous) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setForm({ ...draft(scan.profile), instructions: d.instructions })
                setSuggested(false)
                setError('')
              }}
            >
              <ScanSearch />
              Reset draft to detected settings
            </Button>
          )}
        </fieldset>
        <div className="profile-actions">
          {warning}
          <div className="end">
            {spinner}
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!!busy} type="submit">
              {project ? 'Save project' : 'Connect project'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
