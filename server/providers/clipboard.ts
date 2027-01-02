import type { Page } from 'playwright'

type Mode = 'write' | 'fallback'
type Probe = {
  slopworksCopy: {
    arm: (mode: Mode, event: 'click' | 'keydown') => void
    result: (finish: boolean) => string | null
  }
}

// Install before app scripts can cache the native methods. No clipboard
// permission, OS clipboard access or expected text is given to the page.
export async function isolateClipboard(page: Page) {
  await page.addInitScript(() => {
    let mode: Mode | undefined
    let writes = 0
    let attempted: string | null = null
    let fallback: string | null = null
    Object.defineProperty(window, 'slopworksCopy', {
      value: Object.freeze({
        arm(next: Mode, event: 'click' | 'keydown') {
          mode = undefined
          writes = 0
          attempted = fallback = null
          window.addEventListener(
            event,
            (e) => {
              if (e.isTrusted) mode = next
            },
            { capture: true, once: true },
          )
        },
        result(finish: boolean) {
          const current = mode
          if (finish) mode = undefined
          if (writes !== 1 || !current) return null
          if (current === 'fallback' && attempted !== fallback) return null
          return attempted
        },
      }),
    })
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      value: Object.freeze({
        async writeText(text: string) {
          if (mode) {
            writes++
            if (typeof text === 'string' && text.length <= 2048) attempted = text
            if (mode === 'write') return
          }
          throw new DOMException('Clipboard access denied', 'NotAllowedError')
        },
      }),
    })
    const prompt = window.prompt.bind(window)
    window.prompt = (message, value) => {
      if (mode !== 'fallback' || writes !== 1) return prompt(message, value)
      fallback = value ?? null
      return null
    }
    const exec = document.execCommand.bind(document)
    document.execCommand = (command, ui, value) => {
      if (!/^(copy|cut|paste)$/i.test(command)) return exec(command, ui, value)
      if (command.toLowerCase() !== 'copy' || mode !== 'fallback' || writes !== 1) return false
      fallback = window.getSelection()?.toString() ?? null
      return !!fallback
    }
  })
}

export async function armClipboard(page: Page, mode: Mode, event: 'click' | 'keydown') {
  await page.evaluate(
    ({ mode, event }) =>
      (window as Window & typeof globalThis & Probe).slopworksCopy.arm(mode, event),
    { mode, event },
  )
}

export async function copiedText(page: Page, finish = false) {
  return page.evaluate(
    (done) => (window as Window & typeof globalThis & Probe).slopworksCopy.result(done),
    finish,
  )
}
