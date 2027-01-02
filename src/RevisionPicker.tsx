import { ChevronLeft, ChevronRight } from 'lucide-react'
import { NativeSelect } from '@/components/ui/native-select'
import type { Run } from './model'

export function RevisionPicker({
  history,
  selected,
  onChange,
}: {
  history: Run[]
  selected: Run
  onChange: (run: Run) => void
}) {
  const index = history.findIndex((r) => r.id === selected.id)
  function arrow(offset: 1 | -1) {
    const next = history[index + offset]
    const Icon = offset === 1 ? ChevronLeft : ChevronRight
    return (
      <button
        className="rounded-md border-0 p-1.5 shadow-none text-[var(--muted)] hover:bg-[var(--soft)] disabled:opacity-30"
        aria-label={offset === 1 ? 'Previous revision' : 'Next revision'}
        disabled={!next}
        onClick={() => onChange(next)}
      >
        <Icon />
      </button>
    )
  }
  return (
    <div
      role="group"
      aria-label="Revision history"
      className="inline-flex shrink-0 items-center gap-1"
    >
      {arrow(1)}
      <NativeSelect
        aria-label="Revision"
        value={selected.id}
        onChange={(e) => onChange(history[e.target.selectedIndex])}
        size="sm"
        className="min-w-[100px] tabular-nums"
      >
        {history.map((r, i) => (
          <option key={r.id} value={r.id}>
            v{r.revision}
            {i === 0 ? ' · Latest' : ''}
          </option>
        ))}
      </NativeSelect>
      {arrow(-1)}
    </div>
  )
}
