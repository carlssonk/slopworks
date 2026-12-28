import { Roster } from './Teammates'
import { ClaudeCloud } from './ClaudeCloud'
import { useState, useEffect } from 'react'
import { Bot, Check, Copy, Laptop, Plus, Server, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { usingBuilder, online, type State, type Target } from './model'
import { Modal } from './shared'

type Props = {
  refresh: () => Promise<void>
  state: State
  sending: boolean
  send: (path: string, body: object, success: string) => Promise<boolean>
  request: (path: string, body: object) => Promise<{ code: string }>
}
function Pair({ request, close }: Pick<Props, 'request'> & { close: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [copied, setCopied] = useState(false)
  return (
    <Modal title="Pair a personal runner" close={close}>
      <p>On your Mac or VPS, sign into Codex or Claude Code. From a Slopworks checkout, run</p>
      <code className="rounded-lg bg-secondary px-3 py-3">pnpm runner connect</code>
      <p>
        Enter <strong className="break-all">{location.origin}</strong> and a dedicated Access
        service token for <code>/jobs/*</code>. Generate a pairing code when prompted.
      </p>
      {code && (
        <>
          <label>
            One-time code · expires in five minutes
            <Input readOnly value={code} onFocus={(e) => e.target.select()} className="font-mono" />
          </label>
          <p>
            Keep this code private. Once connected, select the runner below and save your settings.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="end flex-wrap">
        <Button
          variant={code ? 'outline' : 'default'}
          disabled={waiting}
          onClick={async () => {
            setWaiting(true)
            setError('')
            setCopied(false)
            try {
              setCode((await request('runners/pair', {})).code)
            } catch {
              setError('Could not generate a pairing code. Try again.')
            } finally {
              setWaiting(false)
            }
          }}
        >
          {code ? 'Replace code' : 'Generate code'}
        </Button>
        {code && (
          <Button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code)
                setCopied(true)
              } catch {
                setError('Select the code and copy it manually.')
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? 'Copied' : 'Copy code'}
          </Button>
        )}
      </div>
    </Modal>
  )
}

function key(t?: Target) {
  return t ? t.machine + '/' + t.agent : ''
}
export function Agents({ state, send, sending, request, refresh }: Props) {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((v) => v + 1), 5000)
    return () => clearInterval(timer)
  }, [])
  const { machines = [], target, cloud, preview } = state
  const [pairing, setPairing] = useState(false)
  const [revoke, setRevoke] = useState('')
  const local = !cloud && state.agent !== 'External agent'
  const personal = cloud && !preview
  const options: (Target & { label: string; disabled: boolean })[] = machines.flatMap((m) =>
    m.agents.map((agent) => ({
      label: agent + ' · ' + m.name,
      disabled: !online(m) || !!m.paused,
      agent,
      machine: m.id,
    })),
  )
  if (state.routine)
    options.push({
      agent: 'Claude Code Cloud',
      machine: 'routine',
      label: 'Claude Code Cloud · Scheduled task',
      disabled: false,
    })
  const selected = options.find((o) => key(o) === key(target))
  const [choice, choose] = useState(cloud ? key(target) : (state.localAgent ?? ''))
  const [autoRepair, setAutoRepair] = useState(!!state.autoVisualRepair)
  const [reviewer, setReviewer] = useState(
    cloud ? key(state.reviewer) : (state.localReviewer ?? ''),
  )
  const reviewOption = options.find((o) => key(o) === reviewer)
  const [limit, setLimit] = useState(state.parallel ?? 1)
  const selectedMachine = machines.find(
    (m) => m.id === options.find((o) => key(o) === choice)?.machine,
  )
  const change = (id: string, action: string) =>
    send(
      'runners/' + id,
      { action },
      action === 'revoke' ? 'Runner disconnected' : 'Runner updated',
    )
  return (
    <>
      {(!preview || state.studioAvailable) && <Roster state={state} refresh={refresh} />}
      {personal && (
        <section className="card project">
          <div className="between flex-wrap gap-3">
            <h2 className="row">
              <Laptop />
              Personal runners
            </h2>
            <Button variant="outline" onClick={() => setPairing(true)}>
              <Plus />
              Pair runner
            </Button>
          </div>
          {!machines.length && (
            <p>
              Use the subscription on your Mac or VPS. Your CLI login stays on that machine.
              Slopworks sends editable files and feedback, then verifies the edits separately.
            </p>
          )}
          {machines.map((m) => {
            const count = state.runs.filter((r) => usingBuilder(r, m.id)).length
            return (
              <div key={m.id} className="between gap-4 flex-wrap border-t border-border pt-4">
                <div className="grid gap-1 min-w-0">
                  <strong className="flex items-center gap-2 flex-wrap break-all">
                    {m.name}
                    <span className="row text-xs text-muted-foreground">
                      <i
                        className={
                          'size-2 rounded-full ' +
                          (m.paused
                            ? 'bg-amber-500'
                            : online(m)
                              ? 'bg-emerald-500'
                              : 'bg-muted-foreground')
                        }
                      />
                      {m.paused ? 'Paused' : online(m) ? 'Online' : 'Offline'}
                    </span>
                  </strong>
                  <p>
                    {m.agents.join(' · ') || 'No subscription login detected'} · {count}/{m.slots}{' '}
                    slots used
                  </p>
                </div>
                <div className="row flex-wrap">
                  <Button
                    disabled={sending}
                    variant="outline"
                    onClick={() => change(m.id, m.paused ? 'resume' : 'pause')}
                  >
                    {m.paused ? 'Resume' : 'Pause'}
                  </Button>
                  <Button disabled={sending} variant="ghost" onClick={() => setRevoke(m.id)}>
                    Disconnect
                  </Button>
                </div>
              </div>
            )
          })}
        </section>
      )}
      {personal && <ClaudeCloud state={state} send={send} sending={sending} refresh={refresh} />}
      <section className="card project">
        <h2 className="row">
          <Bot /> {preview ? 'Sample agent' : local || cloud ? 'Builder' : state.agent}
        </h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const option = options.find((o) => key(o) === choice)
            if (personal && choice && !option && choice !== key(target)) return
            await send(
              'settings',
              {
                timeout: Number(data.get('timeout')),
                ...(!preview
                  ? { parallel: limit, autoVisualRepair: !!reviewer && autoRepair }
                  : {}),
                ...(personal
                  ? {
                      ...(choice === key(target)
                        ? {}
                        : {
                            target: option
                              ? { machine: option.machine, agent: option.agent }
                              : null,
                          }),
                    }
                  : {}),
                ...(local ? { localAgent: choice || null } : {}),
                ...(!cloud
                  ? { localReviewer: reviewer || null }
                  : personal && reviewer !== key(state.reviewer)
                    ? {
                        reviewer: reviewOption
                          ? { machine: reviewOption.machine, agent: reviewOption.agent }
                          : null,
                      }
                    : {}),
              },
              'Settings saved',
            )
          }}
        >
          {(personal || local) && (
            <label>
              Agent and authentication
              <NativeSelect value={choice} onChange={(e) => choose(e.target.value)}>
                <option value="">
                  {cloud ? 'Managed builder · ' + state.backend : 'Codex · Current CLI login'}
                </option>
                {local && (
                  <>
                    <option value="Codex">Codex · ChatGPT subscription</option>
                    <option value="Claude Code">Claude Code · Claude subscription</option>
                  </>
                )}
                {target && !selected && (
                  <option value={key(target)} disabled>
                    {target.agent} · Runner unavailable
                  </option>
                )}
                {options.map((o) => (
                  <option key={key(o)} value={key(o)} disabled={o.disabled}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {choice.includes('Cloud') && (
            <p>
              Stopping a run discards its output. You may also need to stop the session in the
              provider’s app.
            </p>
          )}
          <p>
            {preview
              ? 'Scripted edits in a disposable Git repository.'
              : choice
                ? 'Subscription only. Slopworks won’t switch to an API key. Provider usage limits and overage settings still apply.'
                : cloud
                  ? 'Uses the configured managed adapter. API charges may apply.'
                  : local
                    ? 'Uses the saved Codex login, which may be a metered API key.'
                    : 'Uses the adapter configured when starting Slopworks.'}
          </p>
          {!preview && (
            <>
              <label>
                Visual reviewer
                <NativeSelect
                  value={reviewer}
                  onChange={(e) => {
                    setReviewer(e.target.value)
                    if (!e.target.value) setAutoRepair(false)
                  }}
                >
                  <option value="">Off</option>
                  {cloud ? (
                    <>
                      {state.reviewer && !reviewOption && reviewer === key(state.reviewer) && (
                        <option value={reviewer} disabled>
                          Reviewer unavailable
                        </option>
                      )}
                      {options.map((o) => (
                        <option key={key(o)} value={key(o)} disabled={o.disabled}>
                          {o.label}
                        </option>
                      ))}
                    </>
                  ) : (
                    <>
                      <option value="Codex">Codex · ChatGPT subscription</option>
                      <option value="Claude Code">Claude Code · Claude subscription</option>
                      <option value="adapter">
                        {local ? 'Codex · Current CLI login' : 'Configured adapter'}
                      </option>
                    </>
                  )}
                </NativeSelect>
              </label>
              {reviewer && (
                <label>
                  Visual corrections
                  <NativeSelect
                    value={autoRepair ? 'once' : 'advisory'}
                    onChange={(e) => setAutoRepair(e.target.value === 'once')}
                  >
                    <option value="advisory">Report only</option>
                    <option value="once">Repair clear defects once</option>
                  </NativeSelect>
                </label>
              )}
              <p>
                One extra agent call per verified visual change. Shares the objective, criteria,
                feedback, screenshots and sampled recording frames.{' '}
                {reviewer && autoRepair
                  ? 'Clear clipping, overlap, overflow or unreadable text can trigger one extra build and visual review. The same checks run again. You still approve publication.'
                  : 'Findings are advisory and never trigger edits or publication.'}
              </p>
              {reviewOption?.agent === 'Claude Code Cloud' && (
                <p>
                  Use the latest task instructions above so Claude can inspect the attached image.
                </p>
              )}
              {reviewer === 'adapter' && <p>Provider charges may apply.</p>}
            </>
          )}
          <div className={'grid gap-4 ' + (!preview ? 'sm:grid-cols-2' : '')}>
            <label>
              Time limit per run (minutes)
              <Input
                type="number"
                name="timeout"
                defaultValue={state.timeout}
                min="1"
                max={cloud && state.backend !== 'Sandbox' ? 30 : 240}
                required
              />
            </label>
            {!preview && (
              <label>
                {cloud ? 'Parallel jobs across projects' : 'Parallel jobs'}
                <NativeSelect
                  name="parallel"
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                >
                  {[1, 2, 3].map((n) => (
                    <option value={n} key={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
          </div>
          {!preview && (
            <p>
              One objective per project.{' '}
              {!cloud && 'Explore and Split can use two slots for one objective. '}
              Extra jobs wait until a slot opens. Lowering the limit lets current runs finish.
            </p>
          )}
          {selectedMachine && selectedMachine.slots < limit && (
            <p role="status">
              {selectedMachine.name} has {selectedMachine.slots} builder{' '}
              {selectedMachine.slots === 1 ? 'slot' : 'slots'}. To build {limit} projects together,
              restart it with <code>SLOPWORKS_SLOTS={limit} pnpm runner start</code>.
            </p>
          )}
          <div className="row">
            <Button
              type="submit"
              disabled={
                sending ||
                !!(
                  personal &&
                  reviewer &&
                  reviewer !== key(state.reviewer) &&
                  (!reviewOption || reviewOption.disabled)
                ) ||
                !!(
                  personal &&
                  choice &&
                  choice !== key(target) &&
                  !options.some((o) => key(o) === choice)
                )
              }
            >
              Save settings
            </Button>
          </div>
        </form>
        {personal && (
          <>
            <hr />
            <div className="row">
              <Server />
              <strong>
                {state.backend === 'Sandbox' ? 'Cloudflare Sandbox' : 'GitHub Actions'}
              </strong>
            </div>
            <p>
              One job per project. Verification and publishing run separately. Only the publisher
              can push an approved commit.
            </p>
          </>
        )}
        {local && (
          <p className="row">
            <ShieldCheck />
            Sign in through the official CLI before starting.
          </p>
        )}
      </section>
      {pairing && <Pair request={request} close={() => setPairing(false)} />}
      {revoke && (
        <Modal title="Disconnect runner?" close={() => setRevoke('')}>
          <p>
            This revokes the connection and stops pending builds on this runner. Pair it again to
            reconnect.
          </p>
          <div className="end">
            <Button variant="outline" onClick={() => setRevoke('')}>
              Cancel
            </Button>
            <Button
              disabled={sending}
              onClick={async () => {
                setRevoke('')
                await change(revoke, 'revoke')
              }}
            >
              Disconnect runner
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
