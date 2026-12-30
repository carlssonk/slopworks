import { useEffect, useRef, useState } from 'react'
import { request } from './request'

export type LiveEntry = { kind: 'text' | 'command' | 'read' | 'edit' | 'tool'; text: string }
const names = { command: '$', read: 'Read', edit: 'Edit', tool: 'Tool' }

// Follows a local agent while it works. `source` is run/<id> or chat/<project>.
export function LiveOutput({ source }: { source: string }) {
  const [entries, setEntries] = useState<LiveEntry[]>([])
  const box = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  useEffect(() => {
    const stop = new AbortController()
    let after = 0
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      if (!document.hidden)
        try {
          const data = (await request(
            'live/' + source + '?after=' + after,
            undefined,
            stop.signal,
          )) as {
            entries: LiveEntry[]
            next: number
          }
          if (stop.signal.aborted) return
          after = data.next
          if (data.entries.length) setEntries((old) => [...old, ...data.entries].slice(-200))
        } catch {
          /* The page already reports a lost connection. */
        }
      if (!stop.signal.aborted) timer = setTimeout(poll, 1000)
    }
    void poll()
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [source])
  // Keep following the end unless the reader has scrolled up.
  useEffect(() => {
    if (box.current && pinned.current) box.current.scrollTop = box.current.scrollHeight
  }, [entries])
  if (!entries.length) return null
  return (
    <div
      ref={box}
      className="live"
      role="log"
      aria-label="Live output"
      tabIndex={0}
      onScroll={({ currentTarget: el }) => {
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
    >
      {entries.map((entry, i) =>
        entry.kind === 'text' ? (
          <div key={i}>{entry.text}</div>
        ) : (
          <code key={i}>
            <b>{names[entry.kind]}</b> {entry.text}
          </code>
        ),
      )}
    </div>
  )
}
