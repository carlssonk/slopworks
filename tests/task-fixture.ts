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
const terminal = fs.existsSync('.git')
assert(!fs.existsSync('.env') && !fs.existsSync('.npmrc'))
assert(!process.env.SLOPWORKS_DATA)
assert.equal(process.env.SLOPWORKS_MANAGED, '1')
const prompt=fs.readFileSync(0,'utf8')
const {currentRequest:q,conversation,review,base,continuingDraft,mode,goal}=JSON.parse(prompt.trim().split('\n').pop())
if(prompt.includes('reference image or marked review')) {
  assert(fs.existsSync('.slopworks/review.png'))
  if(codex) assert(fs.existsSync(flag('--image')))
}
const resume = codex ? 'resume' : '--resume'
const session = args.includes(resume) ? flag(resume) : crypto.randomUUID()
if(terminal){
  const git=(...args)=>require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim()
  assert.equal(git('rev-parse','HEAD'),base)
  assert.equal(git('remote'),'')
  assert.equal(git('branch','--show-current'),'slopworks')
  if(!continuingDraft) assert.equal(git('status','--porcelain','--untracked-files=no'),'')
  if(q==='Ask first') fs.appendFileSync('index.html','<p>Draft</p>')
  if(q==='Blue') assert(continuingDraft && fs.readFileSync('index.html','utf8').includes('Draft'))
  assert(prompt.includes('Slopworks-managed Terminal task'))
  assert(!args.some(a=>['--ephemeral','--ignore-user-config','--no-subagents','--no-session-persistence','--restricted','--strict-mcp-config','--disable-slash-commands'].includes(a)))
  if(codex){
    assert(args.includes('--json'))
    assert.equal(flag('--sandbox'),'workspace-write')
    assert(args.includes('sandbox_workspace_write.network_access=true'))
    console.log(JSON.stringify({type:'thread.started',thread_id:session}))
    console.log(JSON.stringify({type:'item.started',item:{type:'command_execution',command:'sensitive command'}}))
  } else {
    assert.equal(flag('--permission-mode'),'auto')
    assert.equal(flag('--output-format'),'stream-json')
    console.log(JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',name:'Bash'}]}}))
  }
  if(['Blue','Bigger','Fix marked area','Another','Last'].includes(q)) assert(args.includes(resume))
  if(q==='Bigger') assert(git('log','--format=%s').includes('Updated the heading'))
} else if(codex){
  assert(args.includes('--ephemeral') && args.includes('--ignore-user-config'))
  assert.equal(flag('--sandbox'),'workspace-write')
} else {
  assert(args.includes('--restricted') && args.includes('--strict-mcp-config'))
  assert.equal(flag('--permission-mode'),'acceptEdits')
  assert(args.includes('--no-session-persistence'))
}
const schema=JSON.parse(codex ? fs.readFileSync(flag('--output-schema'),'utf8') : flag('--json-schema'))
assert.equal(schema.additionalProperties,false)
const choosing = conversation.at(-1)?.text === 'Autopilot will choose the first task.'
assert.deepEqual(schema.required,['kind','message','files','deleted','suggestions',...(choosing ? ['firstTask','selectionReason'] : [])])
if(mode === 'open-ended') assert(prompt.includes('including outside the initial feature'))
if(mode === 'focused') assert(prompt.includes(choosing ? 'feature you choose' : 'within the original feature'))
assert.deepEqual(schema.properties.kind.enum,['change','question','answer'])
for(const key of ['files','deleted','suggestions'])
  assert.deepEqual(schema.properties[key], {type:'array',items:{type:'string'}})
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
  fs.writeFileSync('index.html',original+'<h2>'+(choosing ? 'Clear heading' : q)+'</h2>\n')
  if(choosing) {
    assert(!goal && prompt.includes('choose one valuable concrete first task'))
    result.firstTask='Clarify the heading'
    result.selectionReason='The page title is ambiguous.'
  }
  if(choosing || q==='Add menu search') result.suggestions=[mode==='focused' ? 'Polish this feature' : 'Improve checkout']
  if(q==='Polish this feature' || q==='Improve checkout') assert(['Clarify the heading','Add menu search'].includes(goal))
  if(q==='First') result.suggestions=['Another','Alternative']
  if(q==='Another') result.suggestions=['Last']
  if(q==='Last') result.suggestions=['Never']
  if(q==='Follow') result.suggestions=['Hang']
  fs.writeFileSync('undeclared.txt','should not be committed')
}
if(codex) fs.writeFileSync(flag('--output-last-message'),JSON.stringify(result))
else if(terminal) process.stdout.write(JSON.stringify({type:'result',session_id:session,structured_output:result}))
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
