import type { Membership } from '../server/links'
import { useState } from 'react'
import { ArrowUp, GitBranch, Plus, Settings2, Trash2 } from 'lucide-react'
import { projectVersion, repoNames, type Project, type State } from './model'
import { ProjectEditor, args, command } from './ProjectEditor'
import { Modal } from './shared'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { request, useAction } from './request'

type View = { kind: 'settings' | 'list' } | { kind: 'edit' | 'remove'; id: string }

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
  const [view, show] = useState<View>({ kind: settings ? 'settings' : 'list' })
  const [name, setName] = useState(p.name)
  const [version, setVersion] = useState(projectVersion(p))
  const dirty = name !== p.name
  const { busy, error, setError, perform } = useAction()
  const [check, setCheck] = useState(command(p.integration))
  const [notice, setNotice] = useState('')
  async function saved(next: Project) {
    await refresh()
    setVersion(projectVersion(next))
    setCheck(command(next.integration))
    show({ kind: 'list' })
    setError('')
    setNotice('Repository settings saved')
  }
  function update(data: Membership, done?: () => void) {
    setNotice('')
    return perform(async () => {
      if (data.action === 'integration' && check.trim()) data.command = args(check)
      const next = await request<Project>('projects/' + p.id + '/repositories', data)
      await saved(next)
      done?.()
    })
  }
  if (view.kind === 'settings')
    return (
      <Modal title="Project settings" close={close}>
        <form
          className="profile-editor"
          onSubmit={(e) => {
            e.preventDefault()
            void update({ action: 'details', version, name }, close)
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Project name
              <Input
                required
                maxLength={64}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <Button variant="outline" disabled={dirty} onClick={() => show({ kind: 'list' })}>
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
  if (view.kind === 'edit')
    return (
      <ProjectEditor
        kind="repository"
        version={version}
        key={view.id}
        owner={p}
        state={state}
        project={repos.find((repo) => repo.id === view.id)}
        close={() => show({ kind: 'list' })}
        saved={saved}
      />
    )
  return (
    <Modal title="Repositories" close={close}>
      <div className="repo-manager">
        <div className="between wrap">
          <strong>{p.name}</strong>
          <Button size="sm" disabled={busy} onClick={() => show({ kind: 'edit', id: 'new' })}>
            <Plus />
            Add repository
          </Button>
        </div>
        <p>
          {repos.length > 1
            ? 'Releases proceed in the order shown.'
            : 'Review and release related changes across repositories together.'}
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
                      void update({ action: 'order', version, ids })
                    }}
                  >
                    <ArrowUp size={16} />
                  </button>
                )}
                <button
                  className="icon"
                  disabled={busy}
                  aria-label={'Edit ' + repo.key}
                  onClick={() => show({ kind: 'edit', id: repo.id })}
                >
                  <Settings2 size={17} />
                </button>
                {repos.length > 1 && (
                  <button
                    className="icon"
                    disabled={busy}
                    aria-label={'Remove ' + repo.key}
                    onClick={() => show({ kind: 'remove', id: repo.id })}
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
                      version,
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
            {view.kind === 'remove' && view.id === repo.id && (
              <>
                <p>Remove {repo.key} from this project? Its Git files will stay intact.</p>
                <div className="end">
                  <Button variant="outline" onClick={() => show({ kind: 'list' })}>
                    Cancel
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void update({ action: 'remove', version, id: repo.id })}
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
                onClick={() => void update({ version, action: 'integration' })}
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
