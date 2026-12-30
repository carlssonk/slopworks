import { planned } from './layers.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { harness } from './cloud-harness.ts'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { instructions } from '../server/builder.ts'
import { repositoryInstructions } from '../server/repository-builder.ts'
import { visualPacket } from '../server/visual.ts'
import { preferenceExamples, projectSuggestions, type Run } from '../src/model.ts'
import { pinPreferences, updatePreferences } from '../server/preferences.ts'
import { retryContext } from '../server/retry.ts'

const rule = 'Keep controls compact on mobile.'
const reason = 'The mobile controls take up too much space.'
test('Visual preferences are confirmed from feedback, editable on mobile and pinned to the next project run', async (t) => {
  const h = await harness()
  t.after(h.close)
  const original = await h.seed()
  const path = 'projects/' + original.project + '/preferences'
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(7500)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  await page.goto(h.url)
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Reject')
  await page.getByRole('textbox').fill(reason)
  await click('Reject change')
  await click('Remember…')
  const field = page.getByLabel('What should agents remember?')
  assert.equal(await field.inputValue(), reason)
  assert.equal((await h.state()).preferences?.[original.project], undefined)
  if (process.env.SLOPWORKS_SCREENSHOTS)
    await page.screenshot({ path: '.slopworks-cloud/prefs-confirm.png' })
  await field.fill(rule)
  await click('Save preference')
  const dialog = page.getByRole('dialog', { name: 'Visual preferences' })
  await dialog.getByText(rule, { exact: true }).waitFor()
  const state = await h.state()
  const book = state.preferences![original.project]
  assert.equal(book.rules.length, 1)
  assert.equal(book.rules[0].text, rule)
  assert.equal(preferenceExamples(state.runs[0]).length, 0)
  assert.equal(state.runs[0].reason, reason)
  assert.equal(h.jobs.length, 1)
  assert.equal(h.fires.length, 0)
  assert.equal(h.head(), original.base)
  assert.ok(!(await h.request(path, { action: 'remove', id: book.rules[0].id, version: 0 })).ok)
  await click('Close')
  await click('Projects')
  await click('Visual preferences')
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  await h.api('runs', {
    project: original.project,
    goal: 'Change logo',
    criteria: '',
    layers: planned,
  })
  if (process.env.SLOPWORKS_SCREENSHOTS)
    await page.screenshot({ path: '.slopworks-cloud/prefs-list.png' })
  await click('Edit')
  await field.fill('Keep the toolbar short.')
  await click('Save preference')
  await dialog.getByText('Keep the toolbar short.', { exact: true }).waitFor()
  await click('Remove')
  await click('Confirm removal')
  await dialog.getByText('Saved · 0/12').waitFor()
  const after = await h.state()
  assert.deepEqual(after.runs[0].preferences, [rule])
  assert.equal(after.preferences![original.project].rules.length, 0)
  assert.equal(after.runs[1].preferences, undefined)
  assert.equal(after.runs[1].status, 'rejected')
  await h.api('runs/' + after.runs[0].id, { action: 'cancel' })
})

test('Visual preferences never cross project boundaries or change a replay, and cannot be supplied by an agent', async (t) => {
  const h = await harness()
  t.after(h.close)
  const store = new Store(join(h.repo, '..', 'preferences'))
  const p = store.add(h.repo)
  const app = api(store, 12345)
  const post = (body: object) =>
    app.request('http://localhost:12345/api/projects/' + p.id + '/preferences', {
      method: 'POST',
      headers: {
        host: 'localhost:12345',
        origin: 'http://localhost:12345',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  const original = store.start(p.id, 'Use small icons', '')
  store.active.clear()
  original.status = 'approved'
  const [source] = preferenceExamples(original)
  assert.equal(source.kind, 'Approved')
  original.visual = { status: 'unavailable', reason: 'invalid' }
  const other = { ...p, id: crypto.randomUUID() }
  store.state.projects.push(other)
  const add = { action: 'add', version: 0, text: rule, source: source.source }
  assert.throws(() => updatePreferences(store.state, other.id, add), /no longer available/)
  assert.equal((await post({ ...add, source: original.id + '/Design' })).status, 400)
  assert.equal((await post({ ...add, text: 'bad\nrule' })).status, 400)
  assert.equal((await post({ ...add, text: 'x'.repeat(241) })).status, 400)
  assert.equal((await post(add)).status, 200)
  assert.equal(
    (await post({ ...add, version: 1, source: undefined, text: rule.toUpperCase() })).status,
    400,
  )
  const reopened = new Store(store.dir)
  const next = reopened.start(p.id, 'Use large icons this time', '', undefined, undefined, {
    layers: planned,
  })
  assert.deepEqual(next.preferences, [rule])
  assert.equal(original.preferences, undefined)
  for (const prompt of [
    instructions(p, next, next.base, new AbortController().signal),
    repositoryInstructions(p, next),
    visualPacket(next, 'image').prompt,
  ]) {
    assert.ok(prompt.includes(rule))
    assert.ok(!prompt.includes(original.goal))
    assert.ok(prompt.includes(next.goal))
  }
  const edited = { ...original, status: 'failed' as const }
  const retry = {
    ...original,
    ...retryContext([edited], edited, p, original.base, original.branch),
  }
  pinPreferences(reopened.state, retry)
  assert.equal(retry.preferences, undefined)
  const repair: Run = {
    ...original,
    parent: original.id,
    visualRepair: { kind: 'overlap', confidence: 'high', zone: 'top', view: 'desktop' },
  }
  pinPreferences(reopened.state, repair)
  assert.equal(repair.preferences, undefined)
  const untouched = { ...original, project: other.id }
  pinPreferences(reopened.state, untouched)
  assert.equal(untouched.preferences, undefined)
  const redirect: Run = {
    ...original,
    id: crypto.randomUUID(),
    parent: original.id,
    status: 'building',
    feedback: reason,
  }
  const repeat = { ...redirect, id: crypto.randomUUID(), feedback: reason.toUpperCase() }
  reopened.state.runs.unshift(redirect, repeat)
  const groups = projectSuggestions(reopened.state, p.id)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].sources.length, 2)
  const [example] = preferenceExamples(redirect)
  assert.equal(example.kind, 'Redirected')
  updatePreferences(reopened.state, p.id, { action: 'dismiss', version: 1, source: example.source })
  assert.equal(preferenceExamples(redirect).length, 0)
  assert.equal(preferenceExamples(repeat).length, 0)
  assert.equal(redirect.feedback, reason)
  assert.equal(reopened.state.preferences![p.id].rules.length, 1)
})
