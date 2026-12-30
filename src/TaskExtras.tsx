import { Button } from '@/components/ui/button'
import { layerLabels, offeredLayers, withRequired, type Layer } from './layers'

export function TaskExtras({
  value,
  change,
  browser,
  saved,
  save,
}: {
  value: Layer[]
  change: (layers: Layer[]) => void
  browser: boolean
  // The project's own choice for new tasks.
  saved: Layer[]
  save: (layers: Layer[]) => void
}) {
  const names = offeredLayers(browser)
  const chosen = names.filter((name) => value.includes(name))
  const usual = offeredLayers(browser, saved)
  const changed = usual.join() !== chosen.join()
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
        {changed ? (
          <Button size="sm" variant="outline" onClick={() => save(chosen)}>
            {chosen.length ? 'Use these for new tasks' : 'Start new tasks without extras'}
          </Button>
        ) : (
          !!usual.length && <p>New tasks in this project start with these.</p>
        )}
      </div>
    </details>
  )
}
