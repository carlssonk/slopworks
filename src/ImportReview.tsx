import { useEffect, useState } from 'react'
import { GitBranch, ArrowRight, LoaderCircle, ChevronRight } from 'lucide-react'
import { Modal } from './shared'
import { Button } from './components/ui/button'
import { NativeSelect } from './components/ui/native-select'
import { Input } from './components/ui/input'
import { request } from './request'
import { repoNames, type Run, type Project } from './model'

type Branches = { id: string; branch: string; base: string; branches: string[] }
export function ImportReview({
  projects,
  initial,
  parent,
  close,
  done,
}: {
  projects: Project[]
  initial?: Project
  parent?: Run
  close: () => void
  done: (id: string, run: string) => Promise<void>
}) {
  const [project, setProject] = useState(parent?.project ?? initial?.id ?? projects[0]?.id)
  const p = projects.find((p) => p.id === project)
  const [branches, setBranches] = useState<Branches[]>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [heads, setHeads] = useState<Record<string, string>>({})
  const [title, setTitle] = useState(parent?.goal.slice(0, 512) ?? '')
  const [criteria, setCriteria] = useState(parent?.criteria.slice(0, 120) ?? '')
  const [click, setClick] = useState('')
  const [result, setResult] = useState('')
  const codeOnly = p?.runner?.kind === 'cli' && !p.runner.command.length
  const previous = parent?.proof
  const canRepeat =
    previous &&
    !codeOnly &&
    (previous.kind === 'startup' ? 'browser' : previous.kind) === p?.runner?.kind
  const [keep, setKeep] = useState(!!canRepeat)
  useEffect(() => {
    const controller = new AbortController()
    setBranches(undefined)
    setError('')
    if (project)
      request('projects/' + project + '/branches', undefined, controller.signal)
        .then((rows: Branches[]) => {
          if (controller.signal.aborted) return
          setBranches(rows)
          setHeads(
            Object.fromEntries(
              rows.map((row) => [
                row.id,
                parent?.repositories?.find((r) => r.id === row.id)?.source ?? parent?.source ?? '',
              ]),
            ),
          )
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message)
        })
    return () => controller.abort()
  }, [project])
  const refs = Object.fromEntries(
    Object.entries(heads)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  )
  const multi = !!p?.linked?.length
  async function submit() {
    if (!p || !branches || saving) return
    setSaving(true)
    setError('')
    try {
      const proof =
        keep && canRepeat
          ? parent?.proof
          : click.trim() || result.trim()
            ? { kind: 'browser', cases: [{ click: click.trim(), result: result.trim() }] }
            : null
      const data = await request('reviews', {
        project: p.id,
        goal: title.trim(),
        parent: parent?.id,
        ...(multi
          ? { heads: refs }
          : {
              head: refs[branches[0].id],
              base: branches[0].base,
              criteria: codeOnly ? '' : criteria.trim(),
              proof,
            }),
      })
      await done(p.id, data.id)
    } catch (error) {
      setError((error as Error).message)
      setSaving(false)
    }
  }
  return (
    <Modal
      title={parent ? 'Import revision' : 'Import change'}
      close={() => {
        if (!saving) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {!parent ? (
          <label>
            Project
            <NativeSelect
              value={project}
              disabled={saving}
              onChange={(e) => {
                setProject(e.target.value)
                setCriteria('')
                setClick('')
                setResult('')
              }}
            >
              {projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {projects.some((y) => y !== x && y.name === x.name) ? ' · ' + x.path : ''}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : (
          <p>
            {p?.name} · v{parent.revision} stays open until the new review is ready.
          </p>
        )}
        {p &&
          branches &&
          repoNames(p).map((repo) => {
            const row = branches.find((b) => b.id === repo.id)
            if (!row) return null
            return (
              <div key={row.id} className="grid gap-2">
                {!repo.readOnly && (
                  <label>
                    {multi ? repo.key + ' · ' : ''}Branch or commit
                    <Input
                      required={!multi}
                      list={'refs-' + repo.id}
                      autoComplete="off"
                      autoFocus={!multi}
                      value={heads[row.id] ?? ''}
                      onChange={(e) => setHeads({ ...heads, [row.id]: e.target.value })}
                      placeholder={
                        multi ? 'Leave blank for no changes' : 'feature/my-change or full commit ID'
                      }
                    />
                    <datalist id={'refs-' + repo.id}>
                      {row.branches.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </label>
                )}
                <div className="release-target">
                  <GitBranch size={15} />
                  {repo.readOnly ? repo.key + ' · Read only' : 'Release to'} <b>{row.branch}</b>
                  <code>{row.base.slice(0, 8)}</code>
                </div>
              </div>
            )
          })}
        {!branches && !error && <p role="status">Reading branches…</p>}
        <label>
          Title (optional)
          <Input
            value={title}
            maxLength={512}
            placeholder="What changed?"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {parent && ((previous && !canRepeat) || (codeOnly && parent.criteria)) && (
          <p role="status">
            The new project settings cannot repeat all the checks from v{parent.revision}. Review
            the new evidence before approving.
          </p>
        )}
        {p && !multi && !codeOnly && (
          <details className="profile-group">
            <summary>
              <ChevronRight />
              Additional checks
            </summary>
            <div>
              <label>
                Expected text after the change
                <Input
                  value={criteria}
                  maxLength={120}
                  onChange={(e) => setCriteria(e.target.value)}
                />
              </label>
              {parent?.proof && canRepeat && (
                <div className="profile-files">
                  <label>
                    <input
                      type="checkbox"
                      checked={keep}
                      onChange={(e) => setKeep(e.target.checked)}
                    />
                    Repeat the {parent.proof.kind} check from v{parent.revision}
                  </label>
                </div>
              )}
              {!keep && p.runner?.kind === 'browser' && (
                <>
                  <p>To check an interaction, add a button and the text it should reveal.</p>
                  <label>
                    Click selector
                    <Input
                      maxLength={150}
                      value={click}
                      required={!!result.trim()}
                      placeholder="#save"
                      onChange={(e) => setClick(e.target.value)}
                    />
                  </label>
                  <label>
                    Text after click
                    <Input
                      maxLength={200}
                      value={result}
                      required={!!click.trim()}
                      placeholder="Changes saved"
                      onChange={(e) => setResult(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
          </details>
        )}
        <p>
          Only import trusted code. Project checks can run on both revisions before approval.
          Slopworks leaves the release branch unchanged until you approve.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="end">
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={!branches || saving || !Object.keys(refs).length}>
            {saving ? <LoaderCircle className="spin" /> : <ArrowRight />}Start review
          </Button>
        </div>
      </form>
    </Modal>
  )
}
