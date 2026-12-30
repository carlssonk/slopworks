import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type { Store } from '../server/store.ts'
import { layerLabels, type Layer } from '../src/layers.ts'
import type { Run } from '../src/model.ts'
import { checksFailed } from '../src/verification.ts'

// A normal task has no extras. Tests of an extra choose it like an owner would.
export const planned: Layer[] = ['guidance', 'captures', 'criteria', 'repair']
export const everything: Layer[] = [...planned, 'challenge']

// Explore, Autopilot and tasks saved before layers existed use the full
// workflow. A failed check still discards their change.
export function fullWorkflow(run: Run) {
  delete run.layers
  return run
}

// Read why the checks failed, then clear the review for the next attempt.
export function warning(store: Store, run: Run) {
  assert.equal(run.status, 'review', run.error)
  assert.ok(checksFailed(run.verification))
  const row = run.verification!.observations.find((item) => item.label === 'Slopworks checks')!
  store.decide(run.id, 'reject', 'Failed check')
  return row.before?.detail ?? row.after!.detail!
}

// Choose extras on the New task page.
export async function chooseExtras(page: Page, layers: Layer[]) {
  await page.getByText(/^Extras · /).click()
  for (const layer of layers) {
    const box = page.getByRole('checkbox', { name: layerLabels[layer].label })
    if (!(await box.isChecked())) await box.check()
  }
}
