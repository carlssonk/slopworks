import { useEffect, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from './components/ui/button'
import './planning.css'

export type Turn = { question: string; reply: string }
export type PlanDraft = { goal: string; message: string; turns: Turn[]; conversation?: string }
export function readPlan(key: string): PlanDraft {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      typeof data?.goal === 'string' &&
      typeof data.message === 'string' &&
      Array.isArray(data.turns) &&
      data.turns.every((t: Turn) => typeof t?.question === 'string' && typeof t.reply === 'string')
    )
      return data
  } catch {
    /* Storage may be disabled. */
  }
  return { goal: '', message: '', turns: [] }
}
export function savePlan(key: string, data: PlanDraft | null) {
  try {
    if (data) localStorage.setItem(key, JSON.stringify(data))
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}
export function Messages({ turns }: { turns: Turn[] }) {
  return (
    <>
      {turns.map(({ question, reply }, i) => (
        <div className="planning-turn" key={i}>
          <div className="planning-question">{question}</div>
          <strong>Slopworks</strong>
          <div>{reply}</div>
        </div>
      ))}
    </>
  )
}
export function PlanningHistory({ id }: { id: string }) {
  const { turns } = readPlan('slopworks.history.' + id)
  return turns.length ? (
    <details className="planning-history">
      <summary>Planning conversation</summary>
      <Messages turns={turns} />
    </details>
  ) : null
}
export function TaskPage({
  children,
  close,
  title,
}: {
  children: ReactNode
  close: () => void
  title: string
}) {
  useEffect(() => {
    function back(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) close()
    }
    window.addEventListener('keydown', back)
    return () => window.removeEventListener('keydown', back)
  }, [close])
  return (
    <main className="task-page">
      <div className="row">
        <Button size="icon" variant="ghost" aria-label="Close" onClick={close}>
          <ArrowLeft />
        </Button>
        <h1>{title}</h1>
        <Button
          className="jump-task"
          size="sm"
          variant="outline"
          onClick={() =>
            document.querySelector('.task-settings')?.scrollIntoView({ block: 'start' })
          }
        >
          View task
        </Button>
      </div>
      {children}
    </main>
  )
}
