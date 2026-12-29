import { z } from 'zod'
import { goalLimit } from '../src/model.ts'
export const objectiveGoal = z.string().trim().min(1).max(goalLimit)
export const pathRule = z
  .string()
  .max(320)
  .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.\/-]*$/)
  .refine((p) => p.split('/').every((part) => part.length && !part.startsWith('.')))
const arg = z
  .string()
  .max(512)
  .regex(/^[^\0]*$/)
export const argv = z
  .array(arg)
  .min(1)
  .max(32)
  .refine(
    (a) => !!a[0] && /^[a-zA-Z0-9_-]+$/.test(a[0]),
    'Use an executable name followed by arguments.',
  )
const selector = z.string().trim().min(1).max(150)
const role = z.enum(['host', 'guest']).optional()
export const steps = z
  .array(
    z.union([
      z.strictObject({ role, click: selector }),
      z.strictObject({ role, fill: selector, value: arg }),
      z.strictObject({ role, press: selector }),
      z.strictObject({ role, visible: selector }),
      z.strictObject({ role, text: selector }),
    ]),
  )
  .max(32)
const web = z
  .strictObject({
    build: argv.optional(),
    start: argv.optional(),
    port: z
      .number()
      .int()
      .min(1024)
      .max(65535)
      .refine((n) => n !== 8080, 'Port 8080 is reserved.'),
    path: z
      .string()
      .max(512)
      .regex(/^\/(?!\/)[^\s\\?#]*$/, 'Use an app path beginning with /.'),
  })
  .optional()
const hooks = { setup: argv.optional(), check: argv.optional() }
const runner = z.discriminatedUnion('kind', [
  z.strictObject({ ...hooks, kind: z.literal('cli'), command: z.union([z.tuple([]), argv]) }),
  z.strictObject({ ...hooks, web, kind: z.literal('browser'), steps }),
  z.strictObject({
    ...hooks,
    web,
    kind: z.literal('game'),
    seed: z.number().int().nonnegative(),
    steps,
  }),
])
export const direction = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(400)
      .regex(/^[^\p{Cc}]+$/u),
  )
  .refine((items) => items.join('\n').length <= 2000, 'Use up to 2,000 characters per list.')
const shape = z
  .object({
    wildcard: z.strictObject({ principles: direction, goals: direction }).optional(),
    agentChecks: z.boolean().optional(),
    shareRuntime: z.boolean().optional(),
    contextFiles: z.array(pathRule).max(64).optional(),
    repository: z.boolean().optional(),
    name: z.string().trim().min(1).max(64),
    instructions: z.string().trim().max(4000).default(''),
    guidance: z.array(pathRule).max(3).default([]),
    entry: pathRule,
    editable: z
      .array(pathRule)
      .refine((files) => new Set(files).size === files.length, 'Choose distinct files.'),
    visible: z.array(selector).max(12).default([]),
    runner: runner.optional(),
  })
  .strict()
export const contract = shape
  .refine(
    (p) => (p.repository ? p.editable.length === 0 : p.editable.length > 0),
    'Choose editable files or enable repository access.',
  )
  .refine(
    (p) => p.runner || p.editable.every((file) => /\.(css|html)$/.test(file)),
    'Static sites only allow HTML and CSS edits.',
  )
  .refine(
    (p) => p.runner?.kind === 'cli' || p.entry.endsWith('.html') || !!p.runner?.web,
    'Choose an HTML entry or app server.',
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

export const connection = z.strictObject({
  path: z.string().trim().min(1).max(1024),
  profile: contract.optional(),
  base: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
})
export const inspection = connection.pick({ path: true }).extend({ entry: pathRule.optional() })
export const settings = connection
  .required({ profile: true, base: true })
  .omit({ path: true })
  .extend({ taskLimit: z.number().int().min(1).max(5).optional() })
