import { useState } from 'react'
import { NativeSelect } from './components/ui/native-select'
import { Button } from './components/ui/button'
import { objectives, summary, usageTotals } from './metrics'
import { labels } from './shared'
import type { State } from './model'
import './insights.css'

function count(n: number, label: string, plural = label + 's') {
  return n + ' ' + (n === 1 ? label : plural)
}
function usageLabel(stats: ReturnType<typeof usageTotals>) {
  const tokens =
    stats.tokens === undefined
      ? 'Tokens unknown'
      : stats.tokens.toLocaleString() + ' tokens (' + count(stats.tokenReports, 'report') + ')'
  const cost =
    stats.estimate === undefined
      ? 'Estimated cost unknown'
      : 'Estimated cost $' + stats.estimate.toFixed(4) + ' (' + count(stats.reports, 'report') + ')'
  return tokens + ' · ' + cost
}
function duration(ms?: number) {
  if (ms === undefined) return 'Unknown'
  if (ms === 0) return '0s'
  if (ms < 1000) return '<1s'
  if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + 's'
  return Math.round(ms / 6000) / 10 + ' min'
}
export function Insights({
  state,
  open,
  project,
}: {
  state: State
  project?: string
  open: (id: string) => void
}) {
  const [dimension, group] = useState('builder')
  const [days, age] = useState(0)
  const [metric, measure] = useState<'perMinute' | 'keptPerHour'>('perMinute')
  const all = [...state.projects, ...(state.disconnected ?? [])]
  const items = objectives(state.runs).filter((i) => !project || i.root.project === project)
  const total = summary(items, days)
  const findings = (state.autonomy?.sessions ?? [])
    .flatMap((s) => s.findings)
    .filter((f) => !project || f.project === project)
  const discovery = usageTotals(
    findings.flatMap((f) => (f.discoveryUsage ? [f.discoveryUsage] : [])),
  )
  const groups = new Map<string, typeof items>()
  for (const item of items) {
    const key =
      dimension === 'builder'
        ? item.builder
        : dimension === 'work'
          ? item.extra
            ? 'Additional work'
            : 'One attempt'
          : item.root.autonomy
            ? 'Task sessions'
            : 'Manual'
    const values = groups.get(key) ?? []
    values.push(item)
    groups.set(key, values)
  }
  const reports = [...groups].map(([name, group]) => ({
    name,
    group,
    report: summary(group, days),
  }))
  const highest = Math.max(...reports.map((r) => r.report[metric] ?? 0), 0)
  return (
    <section className="insights">
      <div className="between wrap">
        <label>
          Compare by
          <NativeSelect size="sm" value={dimension} onChange={(e) => group(e.target.value)}>
            <option value="builder">Builder</option>
            <option value="work">Additional work</option>
            <option value="origin">Who started it</option>
          </NativeSelect>
        </label>
        <label>
          Follow-up after approval
          <NativeSelect
            size="sm"
            value={String(days)}
            onChange={(e) => age(Number(e.target.value))}
          >
            <option value="0">Any time</option>
            <option value="1">At least 1 day</option>
            <option value="7">At least 7 days</option>
            <option value="30">At least 30 days</option>
          </NativeSelect>
        </label>
      </div>
      {items.length === 0 ? (
        <p>Submit a task to start measuring delivery. Scripted samples are excluded.</p>
      ) : (
        <>
          <dl className="metrics">
            <div>
              <dt>Approved / tasks</dt>
              <dd>
                {total.accepted} / {total.n}
              </dd>
            </div>
            <div>
              <dt>Kept at follow-up</dt>
              <dd>{total.followups ? total.kept + ' / ' + total.followups : 'Unknown'}</dd>
            </div>
            <div>
              <dt>Avg. to first review</dt>
              <dd>{duration(total.ready)}</dd>
            </div>
            <div>
              <dt>Approvals / review minute</dt>
              <dd>{total.perMinute?.toFixed(2) ?? 'Unknown'}</dd>
            </div>
            <div>
              <dt>Kept / review hour</dt>
              <dd>{total.keptPerHour?.toFixed(2) ?? 'Unknown'}</dd>
            </div>
            <div>
              <dt>Reports / approvals</dt>
              <dd>
                {total.followups} / {total.accepted}
              </dd>
            </div>
          </dl>
          {total.timedReports < total.timedApprovals && (
            <p>
              To measure changes kept per hour, record a follow-up in Activity for each timed
              approval after the selected interval. {total.timedReports} of {total.timedApprovals}{' '}
              qualify.
            </p>
          )}
          {reports.length > 1 && (
            <section className="card metric-group">
              <div className="between wrap">
                <h2>Review time and outcomes</h2>
                <NativeSelect
                  aria-label="Comparison metric"
                  size="sm"
                  value={metric}
                  onChange={(e) =>
                    measure(e.target.value === 'keptPerHour' ? 'keptPerHour' : 'perMinute')
                  }
                >
                  <option value="perMinute">Approvals per review minute</option>
                  <option value="keptPerHour">Kept per review hour</option>
                </NativeSelect>
              </div>
              {reports.map(({ name, report }) => (
                <div key={name}>
                  <div className="between wrap">
                    <strong>{name}</strong>
                    <span>
                      {count(report.measured, 'timed task')} ·{' '}
                      {report[metric]?.toFixed(2) ?? 'Unknown'}
                    </span>
                  </div>
                  {report[metric] !== undefined && (
                    <div className="metric-bar" aria-hidden="true">
                      <div
                        style={{ width: (highest ? (100 * report[metric]) / highest : 0) + '%' }}
                      />
                    </div>
                  )}
                </div>
              ))}
              <p>
                Compares tasks with active time recorded for every review, including rejections.
              </p>
            </section>
          )}
          {dimension === 'work' && (
            <p>
              Additional work includes multiple candidates or builders, retries, revisions, repairs,
              investigations and extra opinions. Harder tasks may need more work. These groups show
              observed results and cannot establish cause.
            </p>
          )}
          {reports.map(({ name, group, report }) => {
            return (
              <div key={name} className="card metric-group">
                <div className="between wrap">
                  <h2>{name}</h2>
                  <span>
                    {count(report.n, 'task')} · {count(report.attempts, 'attempt')}
                  </span>
                </div>
                <dl className="metrics">
                  <div>
                    <dt>Approved / rejected</dt>
                    <dd>
                      {report.accepted} / {report.rejected}
                    </dd>
                  </div>
                  <div>
                    <dt>Approved · n={report.decided} decided</dt>
                    <dd>
                      {report.acceptance === undefined
                        ? 'Unknown'
                        : Math.round(report.acceptance * 100) + '%'}
                    </dd>
                  </div>
                  <div>
                    <dt>Avg. queue wait · n={report.started}</dt>
                    <dd>{duration(report.wait)}</dd>
                  </div>
                  <div>
                    <dt>Avg. to review · n={report.timed}</dt>
                    <dd>{duration(report.ready)}</dd>
                  </div>
                  <div>
                    <dt>Review time · n={report.measured}</dt>
                    <dd>{report.measured ? duration(report.reviewed) : 'Unknown'}</dd>
                  </div>
                  <div>
                    <dt>Approvals / review minute</dt>
                    <dd>{report.perMinute?.toFixed(2) ?? 'Unknown'}</dd>
                    <span>{count(report.timedApprovals, 'timed approval')}</span>
                  </div>
                  <div>
                    <dt>Kept / review hour</dt>
                    <dd>{report.keptPerHour?.toFixed(2) ?? 'Unknown'}</dd>
                  </div>
                  <div>
                    <dt>Timed approvals with reports</dt>
                    <dd>
                      {report.timedReports} / {report.timedApprovals}
                    </dd>
                  </div>
                </dl>
                <p>
                  {report.failures} failed · {report.stopped} stopped ·{' '}
                  {count(report.retries, 'retry', 'retries')} · {count(report.repairs, 'repair')} ·{' '}
                  {count(report.redirects, 'redirect')} ({report.repeated} repeated)
                </p>
                <p>
                  {count(report.followups, 'follow-up')} · {report.kept} kept ·{' '}
                  {count(report.regressions, 'regression')} · {report.reverted} reverted
                </p>
                <p>
                  {report.calls === undefined
                    ? 'Call count unknown'
                    : count(report.calls, 'call') +
                      ' logged on ' +
                      report.tracked +
                      '/' +
                      count(report.attempts, 'attempt')}{' '}
                  · {usageLabel(report)}
                </p>
                <details>
                  <summary>Inspect attempts</summary>
                  {group
                    .flatMap((i) => i.attempts)
                    .map((r) => (
                      <div key={r.id} className="metric-attempt">
                        <strong>{r.goal}</strong>
                        <p>
                          {all.find((p) => p.id === r.project)?.name} · {r.provider} ·{' '}
                          {labels[r.status]} · v{r.revision} · {r.id.slice(0, 8)}
                        </p>
                        <p>
                          {r.usage ? count(r.usage.calls, 'call') : 'Call count unknown'} ·{' '}
                          {duration(r.reviewMs)} active review{' '}
                          {r.followup &&
                            ' · ' +
                              r.followup.status +
                              ' on ' +
                              new Date(r.followup.time).toLocaleDateString()}
                        </p>
                        {r.usage && <p>{usageLabel(usageTotals([r.usage]))}</p>}
                        {(r.reason || r.error || r.followup?.note) && (
                          <p>{r.reason || r.error || r.followup?.note}</p>
                        )}
                        {r.checks && (
                          <Button size="sm" variant="outline" onClick={() => open(r.id)}>
                            View change
                          </Button>
                        )}
                      </div>
                    ))}
                </details>
              </div>
            )
          })}
        </>
      )}
      {discovery.tracked > 0 && (
        <div className="card metric-group">
          <h2>Discovery</h2>
          <p>
            {count(discovery.calls!, 'call')} across{' '}
            {count(discovery.tracked, 'project inspection')}, including sessions without a build.
          </p>
          <p>{usageLabel(discovery)}</p>
        </div>
      )}
      <details>
        <summary>How these numbers work</summary>
        <p>
          Grouped by the first attempt. Retries and revisions count toward the same task. Approval
          percentages include only approvals and rejections. Queue wait ends when the first slot is
          reserved. Delivery includes queue time. Active time estimates use the focused tab and
          pause after 30 seconds of inactivity. Only fully timed tasks contribute to approvals per
          minute, including time spent reviewing rejections. Follow-ups are owner reports.
        </p>
        <p>
          Follow-up counts use the latest report on each approved change, filtered by elapsed time
          since approval. Kept per hour includes time spent on rejected work and earlier revisions.
          The rate stays unknown until every timed approval has a qualifying report.
        </p>
        <p>
          Calls count build and review requests. Drafts are excluded and discovery is separate. A
          cost estimate covers only calls with reports. Subscription charges can differ. Small
          groups and differences in project difficulty can skew comparisons.
        </p>
      </details>
    </section>
  )
}
