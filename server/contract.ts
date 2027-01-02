import { z } from 'zod'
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
export const runtimeConfig = z.strictObject({ ...hooks, entry: pathRule, web: web.unwrap() })
export const appRequest = z.strictObject({
  method: z.string(),
  path: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string().optional(),
})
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
const shape = z
  .object({
    repository: z.boolean().optional(),
    name: z.string().trim().min(1).max(64),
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
    'Choose files to release or allow eligible repository files.',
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
export const setup = connection.required().extend({ keep: z.array(z.uuid()).max(8).optional() })
export const settings = setup.omit({ path: true })
