import { objectiveGoal } from './contract.ts'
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
  goal: objectiveGoal,
  criteria: z.string().trim().max(120),
})
export type RetryEdit = z.infer<typeof retryEdit>
export const decision = z
  .strictObject({
    action: z.enum([
      'approve',
      'reject',
      'redirect',
      'reply',
      'cancel',
      'refresh',
      'rerecord',
      'retry',
      'dismiss',
    ]),
    reason: z.string().trim().max(1200).default(''),
    saveCheck: z.boolean().optional(),
    reviewMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
    region: regionSchema.optional(),
    moment: momentSchema.optional(),
    edit: retryEdit.optional(),
  })
  .refine((data) => !data.edit || data.action === 'retry', 'Only retries can edit a task.')
