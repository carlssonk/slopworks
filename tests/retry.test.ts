import { everything, fullWorkflow, planned } from './layers.ts'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { examples } from '../server/examples.ts'
import { git, blob } from '../server/git.ts'
import type { Builder } from '../server/builder.ts'
import { Store } from '../server/store.ts'
import { harness, proofResponse } from './cloud-harness.ts'

type Harness = Awaited<ReturnType<typeof harness>>
async function openFeed(h: Harness, t: TestContext) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 720 } })
  page.setDefaultTimeout(9000)
  await page.route(h.url + '/**', async (route) => {
    const headers = { ...route.request().headers(), 'cf-access-jwt-assertion': h.jwt }
    await route.fulfill({ response: await route.fetch({ headers }) })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto(h.url)
  return { page, button }
}

async function interrupt(h: Harness) {
  const job = h.jobs.at(-1)!
  for (const step of ['claim', 'failed']) {
    const result = await fetch(h.url + '/jobs/' + job.job + '/' + step, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + h.secrets[job.role],
        'content-type': 'application/json',
      },
      body: JSON.stringify({ error: 'Runner interrupted.' }),
    })
    assert.equal(result.status, 200)
  }
}

test('Retry reuses accepted criteria, then verifies and publishes the saved commit without another build', async (t) => {
  const h = await harness(true)
  t.after(h.close)
  await h.api('settings', {
    timeout: 10,
    target: { machine: 'routine', agent: 'Claude Code Cloud' },
  })
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  const { goal, criteria, addition } = examples.browser
  await h.api('runs', { project, goal, criteria, layers: everything })
  async function answer(
    index: number,
    kind: 'criteria' | 'build' | 'plan' | 'challenge',
    fail = false,
  ) {
    for (let i = 0; i < 300 && !h.fires[index]; i++) await sleep(100)
    assert.ok(h.fires[index], 'Expected ' + kind + ' task #' + index)
    const { id, secret } = h.fires[index]
    async function send(step: string, edits?: Record<string, string>) {
      const response = await fetch(h.url + '/jobs/personal/' + step, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Slopworks-Task': secret },
        body: JSON.stringify({ id, edits, workspaceVersion: 1, reason: 'failed' }),
      })
      assert.equal(response.status, 200)
      return response.json()
    }
    const { packet } = await send('claim')
    assert.equal(packet.editable.includes('index.html'), kind === 'build')
    assert.equal(packet.prompt.includes('Before implementation'), kind === 'criteria')
    if (fail) return send('failed')
    if (kind === 'challenge') {
      assert.match(packet.prompt, /Independently attempt/)
      assert.equal(packet.effort, 'high')
      return send('complete', {
        'verification.json': JSON.stringify([
          {
            verdict: 'concern',
            finding: 'A visible item may be an old entry.',
            check: 'Check the actual new entry text.',
          },
        ]),
      })
    }
    return send(
      'complete',
      kind === 'build'
        ? { 'index.html': JSON.parse(packet.prompt.split('\n').at(-1))['index.html'] + addition }
        : proofResponse(packet.prompt),
    )
  }
  const start = () => h.work().catch((e: Error) => e)
  const first = start()
  await answer(0, 'criteria')
  await answer(1, 'build', true)
  assert.ok((await first) instanceof Error)
  const [build] = (await h.state()).runs
  assert.equal(build.status, 'failed')
  assert.ok(build.requirements?.length)
  await h.api('runs/' + build.id, { action: 'retry' })
  const second = start()
  await answer(2, 'build')
  await answer(3, 'plan', true)
  assert.ok((await second) instanceof Error)
  const [verify] = (await h.state()).runs
  assert.equal(verify.resume, 'build')
  assert.equal(verify.status, 'failed')
  assert.ok(verify.saved?.sha)
  assert.equal(verify.retryOf, build.id)
  await h.api('runs/' + verify.id, { action: 'retry' })
  const last = start()
  await answer(4, 'plan')
  await answer(5, 'challenge')
  assert.equal(await last, undefined)
  const [review, ...previous] = (await h.state()).runs
  assert.equal(review.status, 'review', review.error)
  assert.equal(review.resume, 'verification')
  assert.equal(review.candidate, verify.saved.sha)
  assert.equal(review.attempt, 3)
  assert.equal(review.revision, 1)
  assert.equal(review.retryOf, verify.id)
  assert.deepEqual(
    previous.map((r) => r.status),
    ['failed', 'failed'],
  )
  assert.equal(h.fires.length, 6)
  assert.equal(review.challenge?.verdict, 'concern')
  await h.api('runs/' + review.id, { action: 'approve' })
  await h.work()
  assert.equal(h.head(), verify.saved.sha)
})

test('Dismiss persists across reloads, Activity edits a failed run and a new failure offers retry in the feed', async (t) => {
  const h = await harness()
  t.after(h.close)
  const { id: project } = await h.api('projects', { path: 'test/trails' })
  const { goal, criteria } = examples.browser
  await h.api('runs', { project, goal, criteria, layers: everything })
  await interrupt(h)
  const { page, button } = await openFeed(h, t)
  await button('Retry').waitFor()
  assert.ok(await page.locator('.failure').evaluate((el) => el.scrollWidth <= el.clientWidth))
  if (process.env.SLOPWORKS_SCREENSHOTS)
    await page.screenshot({ path: '.slopworks-cloud/retry.png' })
  await button('Dismiss warning').click()
  await page.locator('.failure').waitFor({ state: 'detached' })
  await page.reload()
  await page.getByText('All caught up').waitFor()
  await button('Activity').click()
  await page.getByText('Runner interrupted.').waitFor()
  await button('Edit & retry').click()
  const objective = page.getByLabel('What should change?')
  assert.equal(await objective.inputValue(), goal)
  assert.equal(await page.getByLabel(/Required visible/).count(), 0)
  await objective.fill('New objective after failure')
  await button('Start retry').click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  const [second, first] = (await h.state()).runs
  assert.equal(first.dismissed, true)
  assert.equal(second.goal, 'New objective after failure')
  assert.equal(second.retryOf, first.id)
  assert.equal(second.criteria, criteria)
  assert.equal(second.resume, undefined)
  await assert.rejects(h.api('runs/' + first.id, { action: 'retry' }), /current run/)
  await interrupt(h)
  await page.reload()
  await button('Retry').click()
  await page.locator('.failure').waitFor({ state: 'detached' })
  const [third] = (await h.state()).runs
  assert.equal(third.attempt, 3)
  assert.equal(third.retryOf, second.id)
  await interrupt(h)
  git(
    h.repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--allow-empty',
    '-m',
    'Moved',
  )
  git(h.repo, 'push', h.remote, 'main')
  await assert.rejects(h.api('runs/' + third.id, { action: 'retry' }), /Branch changed/)
  await h.api('runs/' + third.id, { action: 'retry', edit: { goal, criteria } })
  assert.equal((await h.state()).runs[0].base, h.head())
})

test('Retry publication keeps the verified commit and saves its check exactly once on mobile', async (t) => {
  const h = await harness()
  t.after(h.close)
  const p = await h.api('projects', { path: 'test/trails' })
  const { goal, criteria, file, addition } = examples.browser
  await h.api('runs', {
    project: p.id,
    goal,
    criteria,
    layers: planned,
  })
  const builder: Builder = async (project, _run, start) => ({
    [file]: blob(project.path, start, file).toString() + addition,
  })
  builder.ask = async (prompt) => proofResponse(prompt)['verification.json']
  await h.work(undefined, builder)
  const [chosen] = (await h.state()).runs
  assert.equal(chosen.status, 'review', chosen.error)
  await h.api('runs/' + chosen.id, { action: 'approve', saveCheck: true })
  await interrupt(h)
  assert.equal(h.head(), chosen.base)
  const { page, button } = await openFeed(h, t)
  await button('Retry publication').first().click()
  const dialog = page.getByRole('dialog')
  assert.ok((await dialog.innerText()).includes(chosen.candidate!.slice(0, 8)))
  assert.match(await dialog.innerText(), /regression check/)
  await button('Check and publish').click()
  await dialog.waitFor({ state: 'detached' })
  await h.work()
  const result = await h.state()
  assert.equal(h.head(), chosen.candidate)
  assert.equal(result.runs[0].status, 'approved')
  assert.deepEqual(
    result.projects[0].regressions?.map((c) => c.source),
    [chosen.id],
  )
})

test('Retry publication recognizes a completed push without publishing twice', async (t) => {
  const h = await harness()
  t.after(h.close)
  const run = await h.seed()
  const path = 'runs/' + run.id
  await h.api(path, { action: 'approve' })
  await interrupt(h)
  const { page, button } = await openFeed(h, t)
  await button('Dismiss warning').click()
  await page.locator('.failure').waitFor({ state: 'detached' })
  await button('Activity').click()
  await button('Retry publication').click()
  const modal = page.getByRole('dialog')
  await modal.waitFor()
  assert.ok((await modal.innerText()).includes(run.candidate!.slice(0, 8)))
  assert.equal((await h.state()).runs[0].status, 'review')
  await button('Check and publish').click()
  await modal.waitFor({ state: 'detached' })
  const [pending] = (await h.state()).runs
  assert.equal(pending.status, 'publishing')
  assert.ok(!pending.dismissed)
  // Git accepted the second push, but the publisher never acknowledged it.
  const snapshot = await h.media.get(run.id + '/checkpoint-' + run.candidate)
  assert.ok(snapshot)
  const file = join(h.repo, '..', 'verified.bundle')
  writeFileSync(file, Buffer.from(await snapshot.arrayBuffer()))
  git(h.remote, 'bundle', 'unbundle', file)
  git(h.remote, 'update-ref', 'refs/heads/main', run.candidate!, run.base)
  await interrupt(h)
  const jobs = h.jobs.length
  await h.api(path, { action: 'approve' })
  const [approved] = (await h.state()).runs
  assert.equal(approved.status, 'approved')
  assert.equal(approved.publicationFailures?.length, 2)
  assert.equal(h.jobs.length, jobs)
})

test('Retry of a failed redirect retains the feedback and attachment until the parent is resolved', async (t) => {
  const h = await harness()
  t.after(h.close)
  const review = await h.seed()
  const region = { device: 'mobile', x: 10, y: 15, width: 20, height: 30 }
  const reason = 'Use blue here'
  await h.api('runs/' + review.id, { action: 'redirect', reason, region })
  await interrupt(h)
  const [failed] = (await h.state()).runs
  const path = 'runs/' + failed.id
  await h.api(path, { action: 'retry' })
  const [next] = (await h.state()).runs
  assert.equal(next.parent, review.id)
  assert.equal(next.revision, review.revision + 1)
  assert.equal(next.feedback, reason)
  assert.deepEqual(next.region, region)
  await interrupt(h)
  await h.api('runs/' + review.id, { action: 'reject', reason: 'Done' })
  await assert.rejects(h.api(path, { action: 'retry' }), /no longer open/)
})

test('Local retry survives restart and refuses to reuse a changed candidate ref', async (t) => {
  const h = await harness()
  t.after(h.close)
  const dir = join(h.repo, '..', 'state')
  let builds = 0
  const builder = async () => {
    builds++
    return { 'index.html': '<h1>Wrong app</h1>' }
  }
  const store = new Store(dir, builder)
  const p = store.add(h.repo)
  const run = fullWorkflow(store.start(p.id, 'Add text', 'Missing'))
  await store.execute(run)
  assert.equal(run.status, 'failed')
  assert.ok(run.saved)
  store.decide(run.id, 'dismiss', '')
  const reopened = new Store(dir, builder)
  assert.equal(reopened.run(run.id).dismissed, true)
  git(h.repo, 'update-ref', 'refs/slopworks/' + run.id, run.base)
  reopened.decide(run.id, 'retry', '')
  const [attempt] = reopened.state.runs
  for (let i = 0; i < 100 && reopened.active.size; i++) await sleep(50)
  assert.equal(attempt.status, 'failed')
  assert.match(attempt.error!, /Saved candidate changed/)
  assert.equal(builds, 1)
  assert.equal(attempt.dismissed, undefined)
})
