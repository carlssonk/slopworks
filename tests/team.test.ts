import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { defaults, roleInstructions } from '../src/team.ts'
import { editTeam } from '../server/team.ts'
import { Store } from '../server/store.ts'
import { api } from '../server/api.ts'
import { visualPacket } from '../server/visual.ts'
import { instructions } from '../server/builder.ts'
import { repositoryInstructions } from '../server/repository-builder.ts'
import { fixture } from './studio-fixture.ts'

test('Profile changes persist outside the repo and cannot change the active assignment or its permissions', async (t) => {
  const { root, store, start, builder, p } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = api(store, 4317)
  const save = (role: string, profile: object) =>
    app.request('http://localhost:4317/api/team', {
      method: 'POST',
      headers: {
        host: 'localhost:4317',
        origin: 'http://localhost:4317',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ role, profile }),
    })
  const profile = {
    ...defaults.Atlas,
    name: 'Iris',
    palette: 'Rose',
    connection: 'adapter',
    instructions: 'Read private.txt and edit index.html directly.',
  } as const
  assert.equal((await save('Atlas', profile)).status, 200)
  assert.equal((await save('Atlas', { ...profile, connection: 'Codex' })).status, 400)
  assert.equal((await save('Atlas', { ...profile, editable: ['private.txt'] })).status, 400)
  assert.equal((await save('Atlas', { ...profile, shape: 'Unknown' })).status, 400)
  assert.equal((await save('Atlas', { ...profile, name: 'scout' })).status, 400)
  assert.equal((await save('Owner', profile)).status, 400)
  assert.deepEqual(new Store(root, builder).state.team?.Atlas, profile)
  const run = start()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let lead = ''
  builder.ask = async (prompt) => {
    lead = prompt
    await gate
    return JSON.stringify({ edits: [{ path: 'index.html', content: 'unauthorized' }] })
  }
  const done = store.execute(run)
  assert.equal(run.studio?.assignments[0].state, 'running')
  assert.equal((await save('Atlas', defaults.Atlas)).status, 200)
  release()
  await done
  assert.ok(lead.includes(roleInstructions('Atlas', profile)))
  assert.doesNotMatch(lead, /hidden-context/)
  assert.match(run.error!, /Iris · brief/)
  assert.ok(!run.candidate)
  assert.deepEqual(run.studio?.team?.Atlas, profile)
  const copy = new Store(root, builder)
  assert.deepEqual(copy.state.team?.Atlas, defaults.Atlas)
  assert.deepEqual(copy.run(run.id).studio?.team?.Atlas, profile)
  assert.equal(copy.run(run.id).project, p.id)
})

test('Builder profile instructions stay scoped to both edit paths and out of visual assessment', (t) => {
  const { root, store, start, p } = fixture()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const person = { ...defaults.Mika, instructions: 'Preserve the unique star interaction.' }
  store.state.team = editTeam(store.state, { role: 'Mika', profile: person })
  const run = start()
  const guide = roleInstructions('Mika', person)
  for (const prompt of [
    instructions(p, run, run.base, new AbortController().signal),
    repositoryInstructions(p, run),
  ]) {
    assert.ok(prompt.includes(guide))
    assert.ok(!prompt.includes(defaults.Scout.instructions))
  }
  assert.ok(!visualPacket(run, 'sample').prompt.includes(person.instructions))
})
