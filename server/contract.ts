import { z } from 'zod'
const pathRule = z
  .string()
  .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.\/-]*$/)
  .refine((p) => p.split('/').every((part) => part.length && !part.startsWith('.')))
const arg = z
  .string()
  .max(512)
  .regex(/^[^\0]*$/)
const argv = z.array(arg).min(1).max(32)
const selector = z.string().trim().min(1).max(150)
const role = z.enum(['host', 'guest']).optional()
const steps = z
  .array(
    z.union([
      z.strictObject({ role, click: selector }),
      z.strictObject({ role, fill: selector, value: arg }),
      z.strictObject({ role, press: selector }),
      z.strictObject({ role, visible: selector }),
      z.strictObject({ role, text: selector }),
    ]),
  )
  .min(1)
  .max(32)
const hooks = { setup: argv.optional(), check: argv.optional() }
const runner = z.discriminatedUnion('kind', [
  z.strictObject({ ...hooks, kind: z.literal('cli'), command: argv }),
  z.strictObject({ ...hooks, kind: z.literal('browser'), steps }),
  z.strictObject({
    ...hooks,
    kind: z.literal('game'),
    seed: z.number().int().nonnegative(),
    steps,
  }),
])
export const contract = z
  .object({
    name: z.string().trim().min(1).max(64),
    entry: pathRule,
    editable: z.array(pathRule).min(1).max(12),
    visible: z.array(selector).max(12).default([]),
    runner: runner.optional(),
  })
  .strict()
  .refine(
    (p) => p.runner || p.editable.every((file) => /\.(css|html)$/.test(file)),
    'Static sites only allow HTML and CSS edits.',
  )
  .refine(
    (p) => p.runner?.kind === 'cli' || (p.entry.endsWith('.html') && p.visible.length),
    'Browser projects need an HTML entry and visible elements.',
  )
  .refine(
    (p) => p.runner?.kind !== 'browser' || p.runner.steps.every((step) => !step.role),
    'Roles require a game runner.',
  )
  .refine(
    ({ runner: r }) =>
      r?.kind !== 'game' ||
      (r.steps.every((step) => step.role) &&
        ['host', 'guest'].every((role) =>
          r.steps.some((step) => step.role === role && ('text' in step || 'visible' in step)),
        )),
    'Game steps need a role and an assertion for each player.',
  )
