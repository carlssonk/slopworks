import { mkdtempSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { git } from '../server/git.ts'
import { instructions, type Builder } from '../server/builder.ts'
import { Store } from '../server/store.ts'

export const goal = 'Add a rain toggle that changes the scene and stays on after a reload.'
export const plan = {
  scope: goal,
  constraints: 'Keep clear skies as the default.',
  risks: 'The toggle and the renderer must agree on the weather value.',
  interface: 'Call renderWeather(mode) with the string rain or clear. Default to clear.',
  order: 'parallel',
  integrator: 1,
  parts: [
    { task: 'Add a toggle and save the mode on this device.', files: ['index.html'] },
    { task: 'Render the selected weather and show the current conditions.', files: ['weather.js'] },
  ],
  requirements: [
    { label: 'Switch to rain and keep the rainy scene after a reload.', interactive: true },
  ],
}
const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>North Coast</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0c1a21;color:#f7f6ec;display:grid;place-items:center;min-height:100vh;font:18px system-ui}
main{width:min(90vw,670px)}small{font-size:11px;letter-spacing:.23em;color:#aed2c9}h1{font-size:clamp(34px,6vw,58px);letter-spacing:-.05em;margin:4px 0 22px}
#scene{border-radius:20px;position:relative;overflow:hidden;height:min(45vh,340px);background:radial-gradient(circle at 68% 32%,#fff5b4 0 9%,transparent 9.3%),linear-gradient(#779bbc,#fdc49e 64%,#467084 64%,#25475d)}
#scene:before{content:"";position:absolute;inset:0;background:#193641;clip-path:polygon(0 26%,38% 62%,60% 66%,0 80%,0 100%,100% 100%,100% 40%,76% 57%,64% 71%,100% 72%,100% 100%,0 100%)}
#scene.rain{background:linear-gradient(#4b6478,#93afb8 64%,#345365 64%,#203345)}
.rain:after{content:"";position:absolute;inset:0;background:linear-gradient(112deg,transparent 46%,#d7f0ff66 46% 50%,transparent 50%) 0 0/24px 36px}
footer{display:flex;align-items:center;justify-content:space-between;margin-top:12px}
button{color:#102a31;background:#aee6d7;border:0;border-radius:20px;padding:10px 24px;font:inherit;cursor:pointer}
</style>
<main><small>FIELD STATION &nbsp; / &nbsp; 01</small><h1>North Coast</h1>
<div id="scene"></div>
<footer><p id="sky">Clear skies</p></footer>
</main>
<script src="weather.js"></script>
</html>`
export const controls = html
  .replace('</footer>', '<button id="rain" aria-pressed="false">Rain</button></footer>')
  .replace(
    '</html>',
    `<script>
const toggle = document.querySelector('#rain')
function apply(mode){
  toggle.setAttribute('aria-pressed',String(mode==='rain'))
  localStorage.setItem('weather',mode)
  renderWeather(mode)
}
toggle.onclick=()=>apply(localStorage.getItem('weather')==='rain'?'clear':'rain')
apply(localStorage.getItem('weather')||'clear')
</script></html>`,
  )
export const renderer = `function renderWeather(mode){
  const wet = mode === 'rain'
  document.querySelector('#scene').className = wet?'rain':''
  document.querySelector('#sky').textContent = wet?'Rain enabled':'Clear skies'
}`
export const broken = renderer.replace("=== 'rain'", "=== 'rainy'")
export function weatherProject(root: string) {
  const repo = join(root, 'North-Coast')
  mkdirSync(repo)
  writeFileSync(join(repo, 'index.html'), html)
  writeFileSync(join(repo, 'weather.js'), '// Weather renderer\n')
  git(repo, 'init', '-b', 'main')
  git(repo, 'add', '.')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial')
  return repo
}

export function fixture(opts: { broken?: boolean; delay?: number } = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'slopworks-split-'))
  const repo = weatherProject(root)
  const calls: string[] = []
  const reviews: string[] = []
  let active = 0,
    peak = 0
  const builder: Builder = async (...args) => {
    const [p, r, , signal] = args
    calls.push(instructions(...args))
    peak = Math.max(peak, ++active)
    try {
      await wait(opts.delay ?? 120, undefined, { signal })
      const file = p.editable[0]
      return {
        [file]:
          file === 'index.html' ? controls : opts.broken && !r.repairReason ? broken : renderer,
      }
    } finally {
      active--
    }
  }
  builder.ask = async (prompt) => {
    if (prompt.startsWith('Atlas')) return JSON.stringify(plan)
    if (prompt.startsWith('Scout')) {
      reviews.push(prompt)
      const defect = prompt.includes("=== 'rainy'")
      return JSON.stringify({
        verdict: defect ? 'changes' : 'pass',
        findings: defect
          ? [{ file: 'weather.js', note: 'Render rain for the mode rain, not rainy.' }]
          : [],
        unexamined: 'Storage disabled by browser policy.',
      })
    }
    return JSON.stringify([
      { click: '#rain' },
      { test: 1, text: 'Rain enabled' },
      { test: 1, visible: '#scene.rain' },
      { reload: true },
      { test: 1, text: 'Rain enabled' },
      { test: 1, visible: '#scene.rain' },
    ])
  }
  const store = new Store(root, builder)
  const project = store.add(repo)
  if (project.runner) project.runner.check = ['node', '--check', 'weather.js']
  store.state.parallel = 2
  store.save()
  const start = () => store.start(project.id, goal, '', undefined, undefined, { mode: 'split' })
  return { store, repo, project, root, builder, reviews, calls, peak: () => peak, start }
}
