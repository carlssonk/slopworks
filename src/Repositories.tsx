import { useState } from 'react'
import { ArrowUp, GitBranch, Plus, Settings2, Trash2 } from 'lucide-react'
import { repoNames, type Project, type State } from './model'
import { ProjectEditor, args, command, ProjectDirection, lines } from './ProjectEditor'
import { Modal } from './shared'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { request } from './request'

export function Repositories({
  project: p,
  state,
  refresh,
  close,
  settings,
}: {
  settings: boolean
  project: Project
  state: State
  refresh: () => Promise<void>
  close: () => void
}) {
  const repos = repoNames(p)
  const [details, showDetails] = useState(settings)
  const [d, draft] = useState({
    name: p.name,
    goals: p.wildcard?.goals.join('\n') ?? '',
    principles: p.wildcard?.principles.join('\n') ?? '',
    instructions: p.instructions ?? '',
  })
  const [version, setVersion] = useState(p.version ?? p.id)
  const dirty =
    d.name !== p.name ||
    d.goals !== (p.wildcard?.goals.join('\n') ?? '') ||
    d.principles !== (p.wildcard?.principles.join('\n') ?? '') ||
    d.instructions !== (p.instructions ?? '')
  const [editing, edit] = useState<string>()
  const [removing, remove] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [check, setCheck] = useState(command(p.integration))
  const [notice, setNotice] = useState('')
  async function update(data: object, done?: () => void) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await request('projects/' + p.id + '/repositories', { ...data, version })
      await refresh()
      setVersion(next.version)
      setCheck(command(next.integration))
      done?.()
      setNotice('Repository settings saved')
      remove(undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (details)
    return (
      <Modal title="Project settings" close={close}>
        <form
          className="profile-editor"
          onSubmit={(e) => {
            e.preventDefault()
            void update(
              {
                action: 'details',
                name: d.name,
                goals: lines(d.goals),
                principles: lines(d.principles),
                instructions: d.instructions,
              },
              close,
            )
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Project name
              <Input
                required
                maxLength={64}
                value={d.name}
                onChange={(e) => draft({ ...d, name: e.target.value })}
              />
            </label>
            <ProjectDirection d={d} patch={(change) => draft({ ...d, ...change })} />
            <Button variant="outline" disabled={dirty} onClick={() => showDetails(false)}>
              Manage repositories · {repos.length}
            </Button>
            {dirty && <p>Save changes before managing repositories.</p>}
            {error && <p role="alert">{error}</p>}
            <div className="end">
              <Button type="submit">Save project</Button>
            </div>
          </fieldset>
        </form>
      </Modal>
    )
  if (editing)
    return (
      <ProjectEditor
        key={editing}
        owner={p}
        state={state}
        project={repos.find((repo) => repo.id === editing)}
        close={() => edit(undefined)}
        saved={async (next) => {
          await refresh()
          setVersion(next.version ?? next.id)
          edit(undefined)
          setError('')
          setNotice('Repository settings saved')
        }}
      />
    )
  return (
    <Modal title="Repositories" close={close}>
      <div className="repo-manager">
        <div className="between wrap">
          <strong>{p.name}</strong>
          <Button size="sm" disabled={busy || p.repository} onClick={() => edit('new')}>
            <Plus />
            Add repository
          </Button>
        </div>
        <p>
          {p.repository
            ? 'Switch to selected file permissions before adding another repository.'
            : repos.length > 1
              ? 'Slopworks checks all branches first and publishes approved changes in the order shown.'
              : 'Add a repository to share tasks, guidance and reviews across your codebases.'}
        </p>
        {repos.map((repo, i) => (
          <div key={repo.id} className="repo-item">
            <div className="between">
              <strong className="row">
                <GitBranch size={16} />
                {repo.key}
              </strong>
              <div className="row">
                {i > 0 && (
                  <button
                    className="icon"
                    disabled={busy}
                    title="Publish earlier"
                    aria-label={'Move ' + repo.key + ' up'}
                    onClick={() => {
                      const ids = repos.map((r) => r.id)
                      ids.splice(i, 1)
                      ids.splice(i - 1, 0, repo.id)
                      void update({ action: 'order', ids })
                    }}
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
                <button
                  className="icon"
                  disabled={busy || p.repository}
                  aria-label={'Edit ' + repo.key}
                  onClick={() => edit(repo.id)}
                >
                  <Settings2 size={17} />
                </button>
                {repos.length > 1 && (
                  <button
                    className="icon"
                    disabled={busy}
                    aria-label={'Remove ' + repo.key}
                    onClick={() => remove(repo.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </div>
            <p className="break-all">
              {repo.path}
              {repo.github ? ' · ' + repo.github.branch : ''}
            </p>
            <div className="between wrap">
              <p>
                {repo.repository
                  ? 'Full repository'
                  : repo.editable.length +
                    (repo.editable.length === 1 ? ' selected file' : ' selected files')}{' '}
                · {repo.runner?.kind ?? 'Static site'}
              </p>
              {repos.length > 1 ? (
                <select
                  disabled={busy}
                  aria-label={'Access for ' + repo.key}
                  value={repo.readOnly ? 'read' : 'write'}
                  onChange={(e) =>
                    void update({
                      action: 'access',
                      id: repo.id,
                      readOnly: e.target.value === 'read',
                    })
                  }
                >
                  <option value="write">Read &amp; write</option>
                  <option value="read">Read only</option>
                </select>
              ) : (
                <span>Read &amp; write</span>
              )}
            </div>
            {removing === repo.id && (
              <>
                <p>Remove {repo.key} from this project? Its Git files will stay intact.</p>
                <div className="end">
                  <Button variant="outline" onClick={() => remove(undefined)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void update({ action: 'remove', id: repo.id })}
                  >
                    Remove repository
                  </Button>
                </div>
              </>
            )}
          </div>
        ))}
        {repos.length > 1 && (
          <details className="profile-group" open={!!p.integration || undefined}>
            <summary>
              Integration check<span>{p.integration ? 'Configured' : 'Optional'}</span>
            </summary>
            <div>
              <p>
                Runs offline on isolated copies before and after the change. Each repository is a
                folder named above. This command can read all tracked files in those copies. Use
                trusted code only.
              </p>
              <label>
                Command
                <Input
                  placeholder={'node ' + repos[0].key + '/integration.js'}
                  value={check}
                  onChange={(e) => setCheck(e.target.value)}
                />
              </label>
              <p>
                A check requires all repositories on every run. Review folder names after adding or
                removing repositories.
              </p>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  try {
                    void update({
                      action: 'integration',
                      command: check.trim() ? args(check) : undefined,
                    })
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              >
                Save check
              </Button>
            </div>
          </details>
        )}
        {error ? <p role="alert">{error}</p> : notice && <p role="status">{notice}</p>}
        <div className="end">
          <Button onClick={close}>Done</Button>
        </div>
      </div>
    </Modal>
  )
}
