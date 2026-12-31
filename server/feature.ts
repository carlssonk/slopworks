import { z } from 'zod'
import { steps as scenario } from './contract.ts'
// Shared by the Worker, local verifier and job image. Never accept arbitrary
// scripts, URLs or commands from a submitted example.
const labelLimit = 512
const view = z.enum(['desktop', 'mobile']).optional()
const sceneNavigation = scenario
  .max(12)
  .refine((steps) => steps.every((s) => !s.role))
  .optional()
export const acceptance = z
  .array(
    z
      .strictObject({
        label: z.string().trim().min(1).max(labelLimit),
        interactive: z.boolean(),
        manual: z.literal(true).optional(),
        navigation: sceneNavigation,
        view,
        clipboard: z.enum(['write', 'fallback']).optional(),
        reproduce: z.literal(true).optional(),
        startup: z
          .strictObject({
            error: z.string().trim().min(4).max(200),
            result: z.string().trim().min(1).max(200),
          })
          .optional(),
      })
      .refine(
        (r) => !(r.clipboard || r.reproduce) || r.interactive,
        'This check requires an interaction.',
      )
      .refine(
        (r) => !r.startup || (!r.interactive && !r.view),
        'Startup checks apply on both screens.',
      ),
  )
  .min(1)
  .max(5)
  .refine((items) =>
    items.every(
      (r, i) =>
        (!r.navigation || i === 0) &&
        (!r.manual || (items.length === 1 && !r.interactive && !r.startup && !r.reproduce)),
    ),
  )
export type Acceptance = z.infer<typeof acceptance>
const selector = z
  .string()
  .trim()
  .min(1)
  .max(220)
  .refine(
    (s) => !s.includes('>>') && !/^(?:xpath|internal:|[a-z]+\s*=)/i.test(s),
    'Use a CSS selector',
  )
const value = z.string().max(200)
const text = value.trim().min(1)
const property = z.string().regex(/^[a-zA-Z-]{1,60}$/)
const test = z.number().int().min(1).max(5)
// A preservation check must observe a positive state on an identifiable
// element and point to a separate effect demonstrated by the same action.
const observed = { test, unchangedDuring: test.optional() }
const step = z.union([
  z.strictObject({ view, click: selector }),
  z.strictObject({ view, hover: selector }),
  z.strictObject({ view, fill: selector, value }),
  z.strictObject({ view, select: selector, value }),
  z.strictObject({
    view,
    press: z.enum([
      'Enter',
      'Escape',
      'Space',
      'Tab',
      'ArrowDown',
      'ArrowUp',
      'ArrowLeft',
      'ArrowRight',
    ]),
  }),
  z.strictObject({ view, reload: z.literal(true) }),
  z.strictObject({ ...observed, visible: selector }),
  z.strictObject({ test, hidden: selector }),
  z.strictObject({ test, text, within: selector.optional() }),
  z.strictObject({ test, absent: text }),
  z.strictObject({ test, count: selector, equals: z.number().int().min(0).max(500) }),
  z.strictObject({ ...observed, field: selector, value }),
  z.strictObject({ ...observed, selector, attribute: property, value }),
  z.strictObject({ ...observed, selector, style: property, value: text }),
  z.strictObject({ test, clipboard: z.string().min(1).max(2048) }),
  z.strictObject({ test, tone: z.enum(['dark', 'light']) }),
])
export type DemoStep = z.infer<typeof step>
// Keep the planner's original step numbers in diagnostics and replay evidence.
export function stepsForView(requirements: Acceptance, steps: DemoStep[], device: string) {
  return steps
    .map((step, index) => ({ step, index }))
    .filter(({ step }) => {
      const scope = 'test' in step ? requirements[step.test - 1]?.view : step.view
      return !scope || scope === device
    })
}

export const featureSchema = z
  .strictObject({
    requirements: acceptance,
    steps: z.array(step).min(1).max(22),
  })
  .superRefine(({ requirements, steps: plan }, ctx) => {
    const invalid = (message: string) => ctx.addIssue({ code: 'custom', message })
    for (const device of ['desktop', 'mobile']) {
      const steps = stepsForView(requirements, plan, device).map(({ step }) => step)
      const covered = new Set<number>()
      let acted = false
      let copied = false
      for (const [i, s] of steps.entries()) {
        if (!('test' in s)) {
          if (!('reload' in s)) acted = true
          copied = false
          continue
        }
        const criterion = requirements[s.test - 1]
        if (!criterion) return invalid('Unknown test number')
        let start = i
        while (start > 0 && 'test' in steps[start - 1]) start--
        const action = steps[start - 1]
        if ('clipboard' in s) {
          if (
            !criterion.clipboard ||
            copied ||
            !action ||
            !('click' in action || 'press' in action)
          )
            return invalid('Check one exact clipboard result per copy action.')
          copied = true
        }
        if ('unchangedDuring' in s && s.unchangedDuring !== undefined) {
          const anchor = s.unchangedDuring
          let end = i + 1
          while (end < steps.length && 'test' in steps[end]) end++
          if (
            !action ||
            'reload' in action ||
            !requirements[anchor - 1]?.interactive ||
            !steps
              .slice(start, end)
              .some(
                (step) => 'test' in step && step.test === anchor && !('unchangedDuring' in step),
              )
          )
            return invalid(
              'An unchanged state must accompany an interaction result for the same action.',
            )
        }
        if (criterion.clipboard ? 'clipboard' in s : !criterion.interactive || acted)
          covered.add(s.test)
      }
      if (
        requirements.some((r, i) => (!r.view || r.view === device) && !covered.has(i + 1)) ||
        (steps.length && !('test' in steps.at(-1)!))
      )
        return invalid(
          'Each applicable requirement needs a result assertion on ' +
            device +
            '. End on an assertion.',
        )
    }
  })
export type Feature = z.infer<typeof featureSchema>
