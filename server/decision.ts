import { z } from 'zod'
import { views } from '../src/model.ts'
const view = z.enum(['desktop', 'mobile', 'terminal', 'host', 'guest'])
const momentSchema = z.strictObject({ device: view, seconds: z.number().min(0).max(1800) })
const regionSchema = z
  .strictObject({
    device: view,
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .refine(
    ({ device, x, y, width, height }) =>
      x + width <= views[device].width && y + height <= views[device].height,
    'The selection must be inside the screenshot.',
  )

const retryEdit = z.strictObject({
  goal: z.string().trim().min(1).max(1200),
  criteria: z.string().trim().max(120),
})
export type RetryEdit = z.infer<typeof retryEdit>
export const decision = z
  .object({
    action: z.enum([
      'approve',
      'reject',
      'redirect',
      'cancel',
      'refresh',
      'rerecord',
      'retry',
      'dismiss',
    ]),
    reason: z.string().trim().max(1200).default(''),
    option: z.string().uuid().optional(),
    region: regionSchema.optional(),
    moment: momentSchema.optional(),
    edit: retryEdit.optional(),
  })
  .refine((data) => !data.edit || data.action === 'retry', 'Only retries can edit an objective.')
