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

const reason = z.string().trim().max(1200)
export const feedback = z
  .strictObject({
    action: z.literal('feedback'),
    reason: reason.min(1, 'Describe the requested changes.'),
    region: regionSchema.optional(),
    moment: momentSchema.optional(),
  })
  .refine((v) => !(v.region && v.moment), 'Choose a region or a video frame.')

export const decision = z.discriminatedUnion('action', [
  feedback,
  z.strictObject({ action: z.literal('approve'), saveCheck: z.boolean().optional() }),
  z.strictObject({ action: z.literal('reject'), reason: reason.default('') }),
  z.strictObject({ action: z.literal('cancel') }),
])
export type Decision = z.output<typeof decision>
