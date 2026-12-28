import { listen, post, type Info } from '../runner/client.ts'
import { examples } from '../server/examples.ts'
import { proofResponse, type harness } from './cloud-harness.ts'

// An outbound listener against Miniflare only. The injected builder never starts a CLI.
export async function studioPreview(h: Awaited<ReturnType<typeof harness>>, signal: AbortSignal) {
  const info: Info = { name: 'Scripted Studio preview', agents: ['Codex'], slots: 1 }
  const { code } = await h.api('runners/pair', {})
  const { secret } = await (await post({ url: h.url, secret: code }, 'connect', info)).json()
  const machine = (await h.state()).machines![0].id
  await h.api('settings', { target: { machine, agent: 'Codex' }, timeout: 5 })
  const project = await h.api('projects', { path: 'test/trails' })
  const result = (data: object) => ({ 'verification.json': JSON.stringify([data]) })
  const listening = listen(
    { url: h.url, secret },
    info,
    signal,
    async (_agent, { prompt, editable }) => {
      if (prompt.split('\n')[0].endsWith(' · Lead.'))
        return result({
          scope: 'Highlight the newest hike in Trail log.',
          constraints: 'Keep previous hikes readable and preserve the logging form.',
          risks: 'A light label on the highlight can be difficult to read.',
          files: ['index.html'],
          requirements: [{ label: 'The newest hike is highlighted.', interactive: false }],
        })
      if (prompt.split('\n')[0].endsWith(' · Reviewer.')) {
        const issue = prompt.includes('color:#fafafa')
        return result({
          verdict: issue ? 'changes' : 'pass',
          findings: issue
            ? [
                {
                  file: 'index.html',
                  note: 'The near-white text on pale green is hard to read. Use dark green for the newest hike.',
                },
              ]
            : [],
          unexamined: 'Screen reader support and other browsers.',
        })
      }
      if (editable[0] === 'verification.json') {
        if (prompt.includes('Before implementation')) return proofResponse(prompt)
        return result({
          test: 1,
          selector: 'li:first-child',
          style: 'background-color',
          value: 'rgb(214, 237, 202)',
        })
      }
      const html: string = JSON.parse(prompt.split('\n').at(-1)!)['index.html']
      if (prompt.includes('consolidated correction'))
        return { 'index.html': html.replace('color:#fafafa', 'color:#173e2e') }
      const color = prompt.includes('Lead brief') ? '#fafafa' : '#173e2e'
      return {
        'index.html':
          html + examples.browser.addition + '<style>li:first-child{color:' + color + '}</style>',
      }
    },
    500,
  )
  return { listening, project }
}
