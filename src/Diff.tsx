import { useMemo } from 'react'

export function parseDiff(text: string) {
  return text.split(/^(?=diff --git )/m).map((chunk) => {
    const lines = chunk.replace(/\n$/, '').split('\n')
    let before = 0,
      after = 0,
      added = 0,
      removed = 0
    const rows = lines.map((line) => {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      if (match) {
        before = Number(match[1])
        after = Number(match[2])
      } else if (before || after) {
        if (line.startsWith('+')) {
          added++
          return { line, kind: 'add', after: after++ }
        }
        if (line.startsWith('-')) {
          removed++
          return { line, kind: 'remove', before: before++ }
        }
        if (line.startsWith(' ')) return { line, kind: 'context', before: before++, after: after++ }
      }
      return { line, kind: 'header' }
    })
    const path = lines[0].match(/^diff --git .*? b\/(.*)$/)?.[1] || 'Changes'
    return { path, rows, added, removed }
  })
}

export function Diff({ text }: { text?: string }) {
  const files = useMemo(() => parseDiff(text || 'No diff available.'), [text])
  return (
    <div className="diff-files">
      {files.map(({ path, rows, added, removed }, index) => (
        <details open key={index + path}>
          <summary>
            {path} <span className="green">+{added}</span>{' '}
            <span className="removed">−{removed}</span>
          </summary>
          <pre tabIndex={0} aria-label={'Changes in ' + path}>
            {rows.map((row, i) => (
              <span key={i} className={'diff-line ' + row.kind}>
                <span aria-hidden="true" data-number={row.before} />
                <span aria-hidden="true" data-number={row.after} />
                <span>
                  {row.line}
                  {'\n'}
                </span>
              </span>
            ))}
          </pre>
        </details>
      ))}
    </div>
  )
}
