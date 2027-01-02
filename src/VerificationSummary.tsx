import type { Run } from './model'
import { finding, type Result, type Observation } from './verification'

function Outcome({ value }: { value?: Result }) {
  if (!value) return <span aria-label="Not run">—</span>
  return (
    <span data-status={value.status}>
      {value.value ?? value.status}
      {value.exit !== undefined && <small>Exit {value.exit}</small>}
    </span>
  )
}

function Observations({ run, issues }: { run: Run; issues: Observation[] }) {
  const report = run.verification
  if (!report) return <p>Earlier run. Full command results are unavailable.</p>
  const rows = [...issues, ...report.observations.filter((row) => !issues.includes(row))]
  return (
    <div className="observations">
      {report.manual && (
        <div className="manual-proof">
          <strong>Manual review</strong>
          <p>{report.manual}</p>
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
                      {(['before', 'after'] as const).map((side) => {
                        const detail = row[side]?.detail
                        return (
                          detail && (
                            <pre key={side}>
                              {side === 'before' ? 'Before' : 'After'}
                              {'\n'}
                              {detail}
                            </pre>
                          )
                        )
                      })}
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

export function VerificationSummary({
  run,
  base,
  supplemental,
  capture,
  manual,
  issues,
}: {
  run: Run
  base: string
  supplemental: boolean
  capture: boolean
  manual: Set<number>
  issues: Observation[]
}) {
  const { feature, builderReport, proof } = run
  const selectors = new Set(
    feature?.steps.flatMap((step) =>
      'visible' in step && manual.has(step.test - 1) ? [step.visible] : [],
    ),
  )
  return (
    <section className="details" tabIndex={0}>
      <Observations run={run} issues={issues} />
      {supplemental && (
        <p>
          {capture
            ? 'The agent supplied these screenshots. Check the viewpoint and timing. '
            : 'Supplemental scenes compare the same view on both commits. '}
          Automated checks and attached frames refer to the original app captures.
        </p>
      )}
      {run.goal.length > 135 && (
        <details>
          <summary>Full description</summary>
          <p className="whitespace-pre-wrap wrap-anywhere">{run.goal}</p>
        </details>
      )}
      {proof && proof.kind !== 'browser' && (
        <details>
          <summary>Owner check · {proof.kind}</summary>
          <pre className="whitespace-pre-wrap wrap-anywhere">{JSON.stringify(proof, null, 2)}</pre>
        </details>
      )}
      {builderReport && (
        <details>
          <summary>Original agent notes · self-reported</summary>
          <p className="break-words whitespace-pre-wrap">{builderReport.observation}</p>
          <ul className="list-disc pl-5 break-words">
            {builderReport.commands.map((command, i) => (
              <li key={i}>{command}</li>
            ))}
          </ul>
        </details>
      )}
      {feature && (
        <>
          {manual.size > 0 && (
            <div className="manual-proof">
              <strong>Check by eye</strong>
              <p>
                Only visibility was confirmed for <code>{[...selectors].join(', ')}</code>. Compare
                the before and after views to judge the result.
              </p>
            </div>
          )}
          <strong>Demo goals · After</strong>
          {feature.requirements.map(({ label, view }, i) => (
            <div className="row" key={i}>
              {manual.has(i) && <b>Check by eye · </b>}
              {view && view + ' only · '}
              {label}
            </div>
          ))}
          <details>
            <summary>Demo steps</summary>
            <ol className="list-decimal pl-5">
              {feature.steps.map((step, i) => (
                <li key={i}>
                  <code>
                    {Object.entries(step)
                      .map(([k, v]) => k + ' ' + v)
                      .join(' · ')}
                  </code>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
      <details>
        <summary>Review details</summary>
        {run.checks?.map((check, i) => (
          <div key={i}>{check}</div>
        ))}
      </details>
      <code>
        {base.slice(0, 8)} → {run.candidate?.slice(0, 8)}
      </code>
    </section>
  )
}
