import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import type { Step } from './model'
import { Button } from './components/ui/button'
import { NativeSelect } from './components/ui/native-select'
import { Input } from './components/ui/input'

const actions = {
  click: ['Click', 'Button selector'],
  fill: ['Fill in', 'Field selector'],
  press: ['Press key', 'Enter'],
  visible: ['Find element', 'Element selector'],
  text: ['Find text', 'Expected text'],
}
type Action = keyof typeof actions
const kinds = Object.keys(actions) as Action[]

function update(previous: Step, action: Action, text: string): Step {
  const { role } = previous
  switch (action) {
    case 'fill':
      return { role, fill: text, value: 'fill' in previous ? previous.value : '' }
    case 'click':
      return { role, click: text }
    case 'press':
      return { role, press: text }
    case 'visible':
      return { role, visible: text }
    case 'text':
      return { role, text }
  }
}

export function Scenario({
  steps,
  game,
  change,
}: {
  steps: Step[]
  game: boolean
  change: (steps: Step[]) => void
}) {
  function edit(i: number, step: Step) {
    change(steps.map((s, index) => (index === i ? step : s)))
  }
  return (
    <details className="profile-group">
      <summary>
        <ChevronRight />
        Recorded scenario{' '}
        <span>
          {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </span>
      </summary>
      <div>
        <p>
          Replay the same steps on both commits. Use CSS selectors for buttons, fields and other
          elements.
        </p>
        {steps.map((step, i) => {
          const kind = kinds.find((key) => key in step)!
          const targets: Partial<Record<Action, string>> = step
          return (
            <div key={i} className="grid gap-2">
              <div className="row">
                <span>{i + 1}.</span>
                {game && (
                  <NativeSelect
                    aria-label={'Player ' + (i + 1)}
                    value={step.role}
                    onChange={(e) =>
                      edit(i, { ...step, role: e.target.value === 'host' ? 'host' : 'guest' })
                    }
                  >
                    <option value="host">Host</option>
                    <option value="guest">Guest</option>
                  </NativeSelect>
                )}
                <NativeSelect
                  aria-label={'Action ' + (i + 1)}
                  value={kind}
                  onChange={(e) => edit(i, update(step, kinds[e.target.selectedIndex], ''))}
                >
                  {kinds.map((key) => (
                    <option key={key} value={key}>
                      {actions[key][0]}
                    </option>
                  ))}
                </NativeSelect>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={'Remove step ' + (i + 1)}
                  onClick={() => change(steps.filter((_, index) => index !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
              <Input
                required
                maxLength={150}
                aria-label={actions[kind][1] + ' ' + (i + 1)}
                placeholder={actions[kind][1]}
                value={targets[kind]}
                onChange={(e) => edit(i, update(step, kind, e.target.value))}
              />
              {'fill' in step && (
                <Input
                  placeholder="Value to enter"
                  maxLength={512}
                  aria-label={'Field value ' + (i + 1)}
                  value={step.value}
                  onChange={(e) => edit(i, { ...step, value: e.target.value })}
                />
              )}
            </div>
          )
        })}
        <Button
          variant="outline"
          disabled={steps.length >= 32}
          onClick={() => change([...steps, { click: '', role: game ? 'host' : undefined }])}
        >
          <Plus />
          Add step
        </Button>
      </div>
    </details>
  )
}
