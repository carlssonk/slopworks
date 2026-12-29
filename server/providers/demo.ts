import type { Locator, Page } from 'playwright'
import { stepsForView, type DemoStep, type Feature } from '../feature.ts'
import { armClipboard, copiedText } from './clipboard.ts'

export class DemoError extends Error {
  readonly planFailure: boolean
  constructor(message: string, planFailure = false) {
    super(message)
    this.planFailure = planFailure
  }
}

export async function inspectPage(page: Page) {
  const tree = await page.locator('body').ariaSnapshot({ timeout: 2000 })
  const controls = await page
    .locator('button, input, select, [role], a, textarea, [data-testid], li')
    .evaluateAll((nodes) =>
      nodes.slice(0, 70).map((el) => el.outerHTML.split('>')[0].slice(0, 220)),
    )
  return tree.slice(0, 4400) + '\n' + controls.join('\n').slice(0, 5000)
}

// Draw inside the isolated capture only. Playwright video omits the OS cursor.
// The closed shadow root keeps the indicator independent of app button styles.
async function point(page: Page, target: Locator, click: boolean) {
  await target.scrollIntoViewIfNeeded({ timeout: 1800 })
  const box = await target.boundingBox({ timeout: 1500 })
  if (!box) throw Error('Target is not visible.')
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.evaluate(
    ({ x, y, click }) => {
      let el = document.querySelector<HTMLElement>('slopworks-pointer')
      if (!el) {
        el = document.createElement('slopworks-pointer')
        el.style.cssText =
          'all:initial;display:block;position:fixed;left:0;top:0;width:1px;height:1px;z-index:2147483647;pointer-events:none;transform:translate(50vw,70vh);transition:transform 300ms cubic-bezier(.25,.7,.25,1)'
        const root = el.attachShadow({ mode: 'closed' })
        root.innerHTML =
          '<svg width="23" height="28" viewBox="0 0 23 28" style="filter:drop-shadow(0 1px 2px #0008)"><path d="M2 2 L2 22 L7 17 L11 26 L16 24 L12 15 L20 15 Z" fill="#141418" stroke="white" stroke-width="1.7" stroke-linejoin="round"/></svg>'
        document.documentElement.append(el)
        el.getBoundingClientRect()
      }
      el.style.transform = 'translate(' + x + 'px,' + y + 'px)'
      if (click) {
        const ring = document.createElement('slopworks-click')
        ring.style.cssText =
          'all:initial;position:fixed;pointer-events:none;z-index:2147483646;width:36px;height:36px;border-radius:50%;border:3px solid #ff3059;box-shadow:0 0 0 1px #fff9;opacity:0;left:' +
          (x - 21) +
          'px;top:' +
          (y - 21) +
          'px'
        document.documentElement.append(ring)
        ring.animate(
          [
            { transform: 'scale(.25)', opacity: 1 },
            { transform: 'scale(1.3)', opacity: 0 },
          ],
          { duration: 480, delay: 320 },
        ).onfinish = () => ring.remove()
      }
    },
    { x, y, click },
  )
  await page.mouse.move(x, y, { steps: 9 })
  await page.waitForTimeout(330)
}

export async function gesture(
  page: Page,
  selector: string,
  action: 'click' | 'hover' | 'fill' | 'select',
  value = '',
  type = false,
) {
  const target = page.locator(selector)
  await target.waitFor({ state: 'visible', timeout: 2000 })
  await point(page, target, action === 'click' || action === 'select')
  const options = { timeout: 2000 }
  if (action === 'click') await target.click(options)
  else if (action === 'hover') await target.hover(options)
  else if (action === 'select') await target.selectOption(value, options)
  else {
    if (
      !type ||
      value.length > 50 ||
      !(await target.evaluate((el) =>
        el.matches('textarea,input:not([type]),input[type=text],input[type=search]'),
      ))
    )
      await target.fill(value, options)
    else {
      await target.fill('', options)
      await target.pressSequentially(value, { delay: 24, timeout: 3500 })
    }
  }
  await page.waitForTimeout(380)
}

type Assertion = Extract<DemoStep, { test: number }>
async function holds(page: Page, s: Assertion) {
  if ('clipboard' in s) return (await copiedText(page)) === s.clipboard
  if ('tone' in s) {
    const brightness = await page.evaluate(() => {
      const body = getComputedStyle(document.body).backgroundColor
      const bg =
        body === 'rgba(0, 0, 0, 0)'
          ? getComputedStyle(document.documentElement).backgroundColor
          : body
      if (bg === 'rgba(0, 0, 0, 0)') return 255
      const numbers = bg.match(/[\d.]+/g)?.map(Number)
      return numbers ? numbers[0] * 0.2126 + numbers[1] * 0.7152 + numbers[2] * 0.0722 : NaN
    })
    return s.tone === 'dark' ? brightness < 110 : brightness > 145
  }
  if ('text' in s && s.within) {
    // Text elsewhere on the page cannot satisfy a targeted result. Match the
    // whole rendered label, accepting only whitespace differences.
    const labels = await page
      .locator(s.within)
      .filter({ visible: true })
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).innerText))
    if (labels.length > 1)
      throw new DemoError('Expected one visible result for ' + s.within + '.', true)
    const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim()
    return typeof labels[0] === 'string' && normalize(labels[0]) === normalize(s.text)
  }
  if ('text' in s || 'absent' in s) {
    const matches = page.getByText('text' in s ? s.text : s.absent, { exact: false })
    const visible = await matches.evaluateAll((nodes) =>
      nodes.some((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden'),
    )
    return 'text' in s ? visible : !visible
  }
  if ('count' in s) return (await page.locator(s.count).count()) === s.equals
  if ('hidden' in s) return (await page.locator(s.hidden).filter({ visible: true }).count()) === 0
  if ('visible' in s) {
    const count = await page.locator(s.visible).filter({ visible: true }).count()
    return s.unchangedDuring ? count === 1 : count > 0
  }
  const el = page.locator('field' in s ? s.field : s.selector)
  if (!(await el.isVisible())) return false
  if ('field' in s) return (await el.inputValue()) === s.value
  if ('attribute' in s) return (await el.getAttribute(s.attribute)) === s.value
  return (
    (await el.evaluate(
      (node, prop) => getComputedStyle(node).getPropertyValue(prop).trim(),
      s.style,
    )) === s.value
  )
}

// Index by step, not requirement. A requirement can have several assertions
// and the same assertion can be repeated before and after a reload.
export type Transitions = Map<number, string>
export async function demonstrate(
  page: Page,
  feature: Feature,
  signal: AbortSignal,
  comparison?: { record: Transitions } | { replay: ReadonlyMap<number, string> },
  view = 'desktop',
  onAction?: () => void,
) {
  const { requirements } = feature
  const selected = stepsForView(requirements, feature.steps, view)
  const steps = selected.map(({ step }) => step)
  const actions: { before: number; after: number }[] = []
  const outcome = () => page.locator('body').ariaSnapshot({ timeout: 2000 })
  const demonstrated = new Set<number>()
  const changedByAction = new Map<number, Set<number>>()
  const preserved: { action: number; test: number; anchor: number }[] = []
  const before = new Map<number, boolean>()
  let lastAction = -1
  await page.waitForTimeout(650)
  for (const [i, s] of steps.entries()) {
    const index = selected[i].index
    signal.throwIfAborted()
    try {
      if ('test' in s) {
        const deadline = Date.now() + 2200
        while (!(await holds(page, s))) {
          if (Date.now() > deadline) {
            // Only a completed action and a false result can distinguish the
            // base. Never interpret a locator, navigation or script error as proof.
            const candidate =
              comparison && 'replay' in comparison ? comparison.replay.get(index) : undefined
            // A renamed selector can fail on the base even when both pages
            // show the same result. Require different accessible output too.
            if (
              candidate !== undefined &&
              before.get(i) === false &&
              ('clipboard' in s || candidate !== (await outcome()))
            ) {
              signal.throwIfAborted()
              return {
                actions,
                difference: { step: index + 1, label: requirements[s.test - 1].label },
              }
            }
            throw new DemoError(
              'Expected ' + JSON.stringify(s) + ' for ' + requirements[s.test - 1].label,
            )
          }
          await page.waitForTimeout(100)
        }
        if ('unchangedDuring' in s && s.unchangedDuring !== undefined) {
          preserved.push({ action: lastAction, test: s.test, anchor: s.unchangedDuring })
        } else if (lastAction >= 0 && before.get(i) === false) {
          if (comparison && 'record' in comparison && requirements[s.test - 1].interactive)
            comparison.record.set(index, 'clipboard' in s ? s.clipboard : await outcome())
          const changed = changedByAction.get(lastAction) ?? new Set<number>()
          changed.add(s.test)
          changedByAction.set(lastAction, changed)
          demonstrated.add(s.test)
        }
        await page.waitForTimeout(400)
        if ('clipboard' in s && (await copiedText(page, true)) !== s.clipboard)
          throw new DemoError('Expected a single stable clipboard result.')
      } else {
        // A visible button or an already true assertion cannot prove an interaction.
        if (!('reload' in s)) {
          lastAction = i
          for (let j = i + 1; j < steps.length; j++) {
            const result = steps[j]
            if (!('test' in result)) {
              if ('reload' in result) continue
              break
            }
            if ('clipboard' in result) {
              if (
                !('click' in s || 'press' in s) ||
                steps.slice(i + 1, j).some((step) => 'reload' in step)
              )
                continue
              await armClipboard(
                page,
                requirements[result.test - 1].clipboard!,
                'click' in s ? 'click' : 'keydown',
              )
              before.set(j, false)
              continue
            }
            const matched = await holds(page, result)
            if ('unchangedDuring' in result && result.unchangedDuring && !matched)
              throw new DemoError(
                'The preserved state must be present before the action for ' +
                  requirements[result.test - 1].label,
                true,
              )
            before.set(j, matched)
          }
        }
        onAction?.()
        const started = performance.now()
        if ('click' in s) await gesture(page, s.click, 'click')
        else if ('fill' in s) await gesture(page, s.fill, 'fill', s.value, true)
        else if ('hover' in s) await gesture(page, s.hover, 'hover')
        else if ('select' in s) await gesture(page, s.select, 'select', s.value)
        else if ('press' in s) await page.keyboard.press(s.press)
        else await page.reload({ waitUntil: 'load' })
        actions.push({ before: started, after: performance.now() })
      }
    } catch (e) {
      signal.throwIfAborted()
      const message = (e as Error).message.slice(0, 320)
      throw new DemoError(
        'Feature step ' + (index + 1) + ' failed. ' + message,
        !(e instanceof DemoError) || e.planFailure,
      )
    }
  }
  // A state that was already true is evidence only alongside a measured
  // transition. A different click or another preservation check cannot qualify.
  for (const { action, test, anchor } of preserved) {
    if (!changedByAction.get(action)?.has(anchor))
      throw new DemoError(
        'No observable change for test ' +
          anchor +
          ' on the action checking ' +
          requirements[test - 1].label,
        true,
      )
    demonstrated.add(test)
  }
  requirements.forEach((r, i) => {
    if ((!r.view || r.view === view) && r.interactive && !demonstrated.has(i + 1))
      throw new DemoError(
        'No observable change demonstrated for ' +
          r.label +
          '. Show a transition or pair an unchangedDuring check with the action that changes another result.',
        true,
      )
  })
  await page.waitForTimeout(1100)
  return { actions, difference: undefined }
}
