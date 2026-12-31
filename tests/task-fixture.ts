import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Task } from '../src/model.ts'

export function mockAgents(root: string) {
  const script = join(root, 'fake-agent')
  writeFileSync(
    script,
    '#!' +
      process.execPath +
      '\n' +
      String.raw`
const fs = require('node:fs')
const assert = require('node:assert/strict')
const args=process.argv.slice(2)
const codex=args[0]==='exec'
const flag=name=>args[args.indexOf(name)+1]
assert(!fs.existsSync('.git') && !fs.existsSync('.env') && !fs.existsSync('.npmrc'))
assert(!process.env.SLOPWORKS_DATA)
if(codex){
  assert(args.includes('--ephemeral') && args.includes('--ignore-user-config'))
  assert.equal(flag('--sandbox'),'workspace-write')
  assert(fs.existsSync(flag('--output-schema')))
} else {
  assert(args.includes('--restricted') && args.includes('--strict-mcp-config'))
  assert.equal(flag('--permission-mode'),'acceptEdits')
  assert(args.includes('--no-session-persistence'))
}
const prompt=fs.readFileSync(0,'utf8')
const {currentRequest:q,conversation,review}=JSON.parse(prompt.trim().split('\n').pop())
const result={kind:'change',message:'Updated the heading',files:['index.html'],deleted:[],suggestions:[]}
const original=fs.readFileSync('index.html','utf8')
if(q==='Ask first') Object.assign(result,{kind:'question',message:'Which color?',files:[]})
else if(q==='What changed?') Object.assign(result,{kind:'answer',message:'The heading changed.',files:[]})
else if(q==='Hang') { setInterval(()=>{},1000); return }
else if(q==='Huge') fs.writeFileSync('index.html','x'.repeat(401000))
else if(q==='Fail') {console.error('secret diagnostics');process.exit(1)}
else if(q==='Escape') result.files=['../escape']
else if(q==='Symlink') {fs.symlinkSync('index.html','link.txt');result.files=['link.txt']}
else if(q==='Delete') {fs.unlinkSync('index.html');result.files=[];result.deleted=['index.html']}
else if(q==='Hidden') result.files=['.env']
else if(q==='Broken') {console.log('no schema');process.exit(0)}
else {
  if(q==='Blue') assert(conversation.some(x=>x.text==='Which color?'))
  if(q==='Fix marked area') {
    assert(review.feedback.region && fs.existsSync('.slopworks/review.png'))
    if(codex) assert(fs.existsSync(flag('--image')))
  }
  if(q==='Another') assert(original.includes('First'))
  if(q==='Last') assert(original.includes('Another'))
  fs.writeFileSync('index.html',original+'<h2>'+q+'</h2>\n')
  if(q==='First') result.suggestions=['Another','Alternative']
  if(q==='Another') result.suggestions=['Last']
  if(q==='Last') result.suggestions=['Never']
  if(q==='Follow') result.suggestions=['Hang']
  fs.writeFileSync('undeclared.txt','should not be committed')
}
if(codex) fs.writeFileSync(flag('--output-last-message'),JSON.stringify(result))
else process.stdout.write(JSON.stringify({structured_output:result}))
`,
    { mode: 0o700 },
  )
  return { codex: script, claude: script }
}
export async function waitTask(t: Task, status: Task['status']) {
  const deadline = Date.now() + 25_000
  while (t.status !== status) {
    assert.ok(
      Date.now() < deadline && (status === 'failed' || t.status !== 'failed'),
      JSON.stringify(t),
    )
    await sleep(20)
  }
}
