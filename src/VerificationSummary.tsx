import type { Run } from './model'
import { concerns, finding, type Result } from './verification'

function Outcome({ value }: { value?: Result }) {
  if (!value) return <span aria-label="Not run">—</span>
  return (
    <span data-status={value.status}>
      {value.value ?? value.status}
      {value.exit !== undefined && <small>Exit {value.exit}</small>}
    </span>
  )
}

export function VerificationSummary({ run }: { run: Run }) {
  const report = run.verification
  if (!report) return <p>Earlier run. Full command results are unavailable.</p>
  const issues = concerns(report)
  const rows = [...issues, ...report.observations.filter((row) => !issues.includes(row))]
  return (
    <div className="observations">
      {report.manual && (
        <div className="manual-proof">
          <strong>Manual review</strong>
          <p>{report.manual}</p>
        </div>
      )}
      {run.workspaceUsage && (
        <div>
          <strong>Agent workspace</strong>
          <p>
            {run.workspaceUsage.commands || run.workspaceUsage.previews ? (
              <>
                {run.workspaceUsage.commands} offline{' '}
                {run.workspaceUsage.commands === 1 ? 'command' : 'commands'} ·{' '}
                {run.workspaceUsage.previews} browser{' '}
                {run.workspaceUsage.previews === 1 ? 'preview' : 'previews'}
                {!!run.workspaceUsage.failures && ' · ' + run.workspaceUsage.failures + ' failed'}
              </>
            ) : (
              'The agent submitted edits without using workspace tools.'
            )}
          </p>
        </div>
      )}
      {run.proposal && (
        <div>
          <strong>Agent claim</strong>
          <p>{run.proposal.claim}</p>
          {run.proposal.command && (
            <details>
              <summary>Proposed command</summary>
              <pre>{JSON.stringify(run.proposal.command)}</pre>
            </details>
          )}
        </div>
      )}
      <strong>Observed by Slopworks</strong>
      {rows.length ? (
        <>
          <p>
            A pass confirms only the condition shown. A dash means there’s no result for that
            revision.
          </p>
          <div className="result-grid result-head">
            <span>Source and check</span>
            <span>Before</span>
            <span>After</span>
          </div>
          {rows.map((row, i) => {
            const change = finding(row)
            const log = row.before?.detail || row.after?.detail
            return (
              <div className="result-row" key={i}>
                <div className="result-grid">
                  <div>
                    <small>{row.source}</small>
                    {change && (
                      <b className={issues.includes(row) ? 'attention' : 'green'}> · {change}</b>
                    )}
                    <div>{row.label}</div>
                  </div>
                  <Outcome value={row.before} />
                  <Outcome value={row.after} />
                </div>
                {log &&
                  (row.after?.status === 'observed' ? (
                    <p>{row.after.detail}</p>
                  ) : (
                    <details>
                      <summary>Output excerpts</summary>
                      {row.before?.detail && (
                        <pre>
                          Before{'\n'}
                          {row.before.detail}
                        </pre>
                      )}
                      {row.after?.detail && (
                        <pre>
                          After{'\n'}
                          {row.after.detail}
                        </pre>
                      )}
                    </details>
                  ))}
              </div>
            )
          })}
        </>
      ) : (
        <p>No automated checks ran. Review the diff before approving.</p>
      )}
      {report.tests.length > 0 && (
        <div>
          <strong>Tests or configuration changed</strong>
          <p>The same command may now test different behavior. Paths are identified by filename.</p>
          <ul>
            {report.tests.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </div>
      )}
      {report.navigation?.length && (
        <details>
          <summary>Agent navigation · both revisions</summary>
          <pre>{report.navigation.join('\n')}</pre>
        </details>
      )}
      <strong>Review needed</strong>
      <p>
        {report.media === 'none' ? 'No visual comparison is available. ' : ''}Decide whether the
        checks cover the request and whether the result meets it. Changes outside this coverage may
        go unnoticed.
      </p>
    </div>
  )
}
