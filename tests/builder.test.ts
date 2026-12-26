import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { commandBuilder } from '../server/builder.ts'
import { Store } from '../server/store.ts'
import { git } from '../server/git.ts'

test('a configured command receives the review context and can propose only allowed edits', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-adapter-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const script = join(dir, 'agent with spaces.mjs')
  const store = new Store(dir, commandBuilder(script, 'test-key'))
  await store.sample()
  const [parent] = store.state.runs
  const p = store.project(parent.project)
  const write = (source: string) =>
    writeFileSync(script, '#!/usr/bin/env node\n' + source, { mode: 0o700 })
  write(`
    import {readFileSync} from 'node:fs'
    import assert from 'node:assert/strict'
    const {prompt,schema,imagePath}=JSON.parse(readFileSync(0,'utf8'))
    assert.equal(process.env.SLOPWORKS_BUILDER_KEY,'test-key')
    assert.equal(process.env.CODEX_API_KEY,undefined)
    assert.equal(process.env.GITHUB_TOKEN,undefined)
    assert.match(prompt,/Choose blue/)
    assert.match(prompt,/desktop screenshot/)
    assert.ok(readFileSync(imagePath).length>100)
    assert.deepEqual(schema.properties.edits.items.properties.path.enum,['site/index.html','site/style.css'])
    const files=JSON.parse(prompt.split('\\n').at(-1))
    console.log(JSON.stringify({edits:[{path:'site/style.css',content:files['site/style.css']+'\\nh1{color:blue!important}'}]}))
  `)
  const run = store.start(p.id, parent.goal, parent.criteria, parent.id, 'Choose blue', {
    region: { device: 'desktop', x: 10, y: 15, width: 20, height: 30 },
  })
  await store.execute(run)
  assert.equal(run.status, 'review', run.error)
  assert.equal(run.provider, 'External agent')
  assert.match(run.diff!, /color:blue/)
  assert.equal(git(p.path, 'rev-parse', 'HEAD'), parent.base)
  for (const [command, message] of [
    ["console.log(JSON.stringify({edits:[{path:'other.mjs',content:'x'}]}))", /invalid edits/],
    ["console.log('x'.repeat(5*1024*1024))", /exceeds 4 MiB/],
    ["console.error('private data'); process.exit(2)", /exit 2/],
  ] as const) {
    write(command)
    await assert.rejects(
      store.builder(
        p,
        run,
        run.candidate!,
        new AbortController().signal,
        join(dir, parent.id, 'desktop-after.png'),
      ),
      message,
    )
  }
  write('setInterval(()=>{},1000)')
  const controller = new AbortController()
  const active = store.builder(p, parent, parent.base, controller.signal)
  controller.abort()
  await assert.rejects(active, { name: 'AbortError' })
})
