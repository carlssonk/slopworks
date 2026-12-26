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

export const decision = z.object({
  action: z.enum(['approve', 'reject', 'redirect', 'cancel']),
  reason: z.string().trim().max(1200).default(''),
  region: regionSchema.optional(),
  moment: momentSchema.optional(),
})
