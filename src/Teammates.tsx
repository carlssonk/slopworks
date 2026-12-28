import { useState } from 'react'
import { Pencil, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { NativeSelect } from '@/components/ui/native-select'
import { Input } from '@/components/ui/input'
import { Modal } from './shared'
import { request } from './request'
import type { Run, State } from './model'
import {
  roles,
  defaults,
  inputs,
  titles,
  connections,
  roleInstructions,
  shapes,
  palettes,
  eyes,
  accessories,
  type Profile,
  type Teammate,
} from './team'

const colors = {
  Sky: '#80caff',
  Apricot: '#ffb16b',
  Mint: '#62dec3',
  Lilac: '#bcabff',
  Rose: '#ff92ac',
}

function activity(run: Run, role: Teammate) {
  const task = run.studio?.assignments.findLast((a) => a.role === role)
  if (task?.state === 'running') return 'Working'
  if (task?.state === 'failed' && run.status === 'failed') return 'Blocked'
  return 'Idle'
}
type Status = ReturnType<typeof activity>
export function Face({ person, status = 'Idle' }: { person: Profile; status?: Status }) {
  const ink = '#161d32'
  const color = colors[person.palette]
  return (
    <svg
      viewBox="0 0 64 64"
      className="team-face"
      aria-hidden="true"
      fill={color}
      stroke={ink}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <g strokeWidth="2.7">
        <path d="M12 61v-4q0-12 20-12t20 12v4" />
        <path d="M24 49q8 17 16 0" fill="#fff" />
        {person.accessory === 'Antenna' && (
          <>
            <path d="M32 17V7" />
            <circle cx="32" cy="6" r="4" />
          </>
        )}
        {person.shape === 'Box' ? (
          <rect x="7" y="12" width="50" height="38" rx="9" />
        ) : person.shape === 'Dome' ? (
          <path d="M7 35a25 23 0 0 1 50 0q0 17-25 17T7 35Z" />
        ) : (
          <path d="M8 32 9 8l15 9q8-2 16 0L55 8l1 24q4 20-24 20T8 32Z" />
        )}
        <path d="M18 22q4-3 10-3" stroke="white" opacity=".8" />
        {person.accessory === 'Headphones' && (
          <>
            <path d="M6 35V23Q6 6 32 6t26 17v12" fill="none" strokeWidth="5" />
            {[2, 53].map((x) => (
              <rect key={x} x={x} y="25" width="9" height="17" rx="4" fill="#faf7ec" />
            ))}
          </>
        )}
        {person.accessory === 'Glasses' && (
          <>
            <path d="M29 32h6" />
            {[20, 44].map((x) => (
              <circle key={x} cx={x} cy="32" r="9" fill="#eafffb" />
            ))}
          </>
        )}
        {[20, 44].map((x) => (
          <g key={x} transform={'translate(' + x + ' 32)'}>
            {person.eyes === 'Focused' ? (
              <path d="M-3 -1h6v2h-6Z" fill={ink} />
            ) : person.eyes === 'Bright' ? (
              <path d="M-4 1q4-7 8 0" fill="none" strokeWidth="3.7" />
            ) : (
              <ellipse rx="2.3" ry="3.8" fill={ink} />
            )}
          </g>
        ))}
        <path
          d={
            status === 'Blocked'
              ? 'M28 44q4-5 8 0'
              : status === 'Working'
                ? 'M29 42h6'
                : 'M28 41q4 5 8 0'
          }
          fill="none"
        />
        {status !== 'Idle' && (
          <>
            <circle cx="52" cy="52" r="10" fill={status === 'Working' ? '#54efb8' : '#ffd072'} />
            <path
              d={status === 'Working' ? 'M54 46l-6 7h5l-3 5 7-7h-5Z' : 'M52 47v6m0 4h.1'}
              fill={ink}
            />
          </>
        )}
      </g>
    </svg>
  )
}

export function Faces({ run }: { run: Run }) {
  const team = run.studio?.team ?? defaults
  return (
    <span className="team-faces" aria-hidden="true">
      {roles.map((role) => (
        <Face key={role} person={team[role]} status={activity(run, role)} />
      ))}
    </span>
  )
}

function Guidance({ role, person }: { role: Teammate; person: Profile }) {
  return (
    <>
      <p>{inputs[role]}</p>
      <p className="whitespace-pre-wrap">{roleInstructions(role, person)}</p>
    </>
  )
}
function Preview({ role, person }: { role: Teammate; person: Profile }) {
  return (
    <details className="team-preview">
      <summary>Instructions and allowed inputs</summary>
      <Guidance role={role} person={person} />
    </details>
  )
}
export function Lineup({ run, state }: { run?: Run; state?: State }) {
  const team = run?.studio?.team ?? state?.team ?? defaults
  const visual = run
    ? (run.reviewer?.agent ?? run.localReviewer)
    : (state?.reviewer?.agent ?? state?.localReviewer)
  return (
    <div className="team-lineup">
      {roles.map((role) => {
        const person = team[role]
        const connection = state
          ? (connections(state).find((c) => c.key === person.connection)?.label ??
            'Connection unavailable')
          : (run?.studio?.connections?.[role] ?? run?.provider)
        const status = run ? activity(run, role) : undefined
        return (
          <details key={role}>
            <summary>
              <Face person={person} status={status} />
              <span>
                <b>{person.name}</b> · {titles[role]}
                {status && ' · ' + status}
                <small>{connection}</small>
              </span>
            </summary>
            {run?.studio && !run.studio.team ? (
              <p>{inputs[role]} This run predates editable profiles.</p>
            ) : (
              <Guidance role={role} person={person} />
            )}
            {role === 'Scout' && visual && (
              <p>
                Image review · {visual === 'adapter' ? 'Local adapter' : visual} receives
                screenshots and sampled frames separately.
              </p>
            )}
          </details>
        )
      })}
    </div>
  )
}
function Editor({
  role,
  state,
  close,
  refresh,
}: {
  role: Teammate
  state: State
  close: () => void
  refresh: () => Promise<void>
}) {
  const [person, set] = useState((state.team ?? defaults)[role])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const options = connections(state)
  const compatible = options.some((c) => c.key === person.connection)
  const attributes = [
    ['shape', 'Shape', shapes],
    ['palette', 'Palette', palettes],
    ['eyes', 'Eyes', eyes],
    ['accessory', 'Accessory', accessories],
  ] as const
  return (
    <Modal title={'Edit ' + titles[role].toLowerCase()} close={close}>
      <form
        className="team-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setSaving(true)
          try {
            await request('team', { role, profile: person })
            await refresh()
            close()
          } catch (e) {
            setError((e as Error).message)
            setSaving(false)
          }
        }}
      >
        <div className="row">
          <Face person={person} />
          <label className="grow min-w-0">
            Display name
            <Input
              value={person.name}
              onChange={(e) => set({ ...person, name: e.target.value })}
              required
              maxLength={24}
            />
          </label>
        </div>
        <div className="grid gap-3 grid-cols-2">
          {attributes.map(([key, label, values]) => (
            <label key={key}>
              {label}
              <NativeSelect
                value={person[key]}
                onChange={(e) => set({ ...person, [key]: e.target.value })}
              >
                {values.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </NativeSelect>
            </label>
          ))}
        </div>
        <label>
          Specialty
          <Input
            value={person.specialty}
            onChange={(e) => set({ ...person, specialty: e.target.value })}
            maxLength={64}
            required
          />
        </label>
        <label>
          Role instructions
          <Textarea
            value={person.instructions}
            onChange={(e) => set({ ...person, instructions: e.target.value })}
            maxLength={800}
          />
        </label>
        <label>
          Connection
          <NativeSelect
            value={person.connection}
            onChange={(e) => set({ ...person, connection: e.target.value })}
          >
            {!compatible && (
              <option disabled value={person.connection}>
                Connection unavailable
              </option>
            )}
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.key === 'default' ? 'Use default · ' : ''}
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        <p>
          {role === 'Mika' ? 'This connection also plans the demo. ' : ''}Only compatible
          connections on the configured runner are listed. Keep secrets out of profiles.
        </p>
        <Preview role={role} person={person} />
        {error && <p role="alert">{error}</p>}
        <div className="between flex-wrap">
          <Button
            variant="ghost"
            onClick={() => {
              set(defaults[role])
              setError('')
            }}
          >
            Reset to defaults
          </Button>
          <Button type="submit" disabled={saving || !compatible}>
            Save profile
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function Roster({ state, refresh }: { state: State; refresh: () => Promise<void> }) {
  const [editing, edit] = useState<Teammate>()
  const team = state.team ?? defaults
  const options = connections(state)
  const recent = new Map<string, Run>()
  for (const run of state.runs) if (!recent.has(run.project)) recent.set(run.project, run)
  return (
    <section className="card project">
      <h2 className="row">
        <UsersRound />
        Studio team
      </h2>
      <div className="team-roster">
        {roles.map((role) => {
          const person = team[role]
          const current = [...recent.values()].filter(
            (r) =>
              r.studio && !r.dismissed && (r.studio.team ?? defaults)[role].name === person.name,
          )
          const status = current.find((r) => activity(r, role) === 'Working')
            ? 'Working'
            : current.find((r) => activity(r, role) === 'Blocked')
              ? 'Blocked'
              : 'Idle'
          const choice = options.find((o) => o.key === person.connection)
          return (
            <button
              type="button"
              className="team-member"
              aria-label={'Edit ' + person.name + ' · ' + titles[role] + ' · ' + status}
              key={role}
              onClick={() => edit(role)}
            >
              <Face person={person} status={status} />
              <span>
                <b>{person.name}</b>
                <span>
                  {titles[role]} · {status}
                </span>
                <span>{person.specialty}</span>
                <small>{choice?.label ?? 'Choose a connection'}</small>
              </span>
              <Pencil />
            </button>
          )
        })}
      </div>
      <p>
        Choose a teammate to edit. Changes apply to new objectives and redirects. Active runs and
        retries keep their original team.
      </p>
      {editing && (
        <Editor role={editing} state={state} refresh={refresh} close={() => edit(undefined)} />
      )}
    </section>
  )
}
