import { layerLabels, layerNames, withRequired, type Layer } from './layers'

export function TaskExtras({
  value,
  change,
  browser,
}: {
  value: Layer[]
  change: (layers: Layer[]) => void
  browser: boolean
}) {
  // Demos and captures need an app to open.
  const names = layerNames.filter((name) => browser || name === 'guidance' || name === 'challenge')
  const chosen = names.filter((name) => value.includes(name))
  return (
    <details className="objective-options">
      <summary>
        Extras · {chosen.length ? chosen.map((name) => layerLabels[name].label).join(', ') : 'None'}
      </summary>
      <div>
        <p>
          The agent gets your prompt and attachments, plus any project instructions you saved. Turn
          on an extra to add to that.
        </p>
        <div className="profile-files task-extras">
          {names.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                checked={value.includes(name)}
                disabled={name === 'criteria' && value.includes('repair')}
                onChange={(e) =>
                  change(
                    withRequired(
                      e.target.checked ? [...value, name] : value.filter((item) => item !== name),
                    ),
                  )
                }
              />
              <span>
                {layerLabels[name].label}
                <small>{layerLabels[name].detail}</small>
              </span>
            </label>
          ))}
        </div>
      </div>
    </details>
  )
}
