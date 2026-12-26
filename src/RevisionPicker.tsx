import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Select } from './catalyst/select'
import type { Run } from './model'

export function RevisionPicker({
  history,
  selected,
  onChange,
}: {
  history: Run[]
  selected: Run
  onChange: (id: string) => void
}) {
  const index = history.findIndex((r) => r.id === selected.id)
  const arrow =
    'rounded-md border-0 p-1.5 shadow-none text-[var(--muted)] hover:bg-[var(--soft)] disabled:opacity-30'
  return (
    <div
      role="group"
      aria-label="Revision history"
      className="inline-flex shrink-0 items-center gap-1"
    >
      <button
        className={arrow}
        aria-label="Previous revision"
        disabled={index === history.length - 1}
        onClick={() => onChange(history[index + 1].id)}
      >
        <ChevronLeft />
      </button>
      <Select
        aria-label="Revision"
        value={selected.id}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-[100px] tabular-nums [&_select]:text-[13px] [&_select]:font-medium [&_select]:py-1"
      >
        {history.map((r, i) => (
          <option key={r.id} value={r.id}>
            v{r.revision}
            {i === 0 ? ' · Latest' : ''}
          </option>
        ))}
      </Select>
      <button
        className={arrow}
        aria-label="Next revision"
        disabled={index === 0}
        onClick={() => onChange(history[index - 1].id)}
      >
        <ChevronRight />
      </button>
    </div>
  )
}
