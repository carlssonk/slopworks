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

export const decision = z
  .strictObject({
    action: z.enum(['approve', 'reject', 'feedback', 'cancel']),
    reason: z.string().trim().max(1200).default(''),
    saveCheck: z.boolean().optional(),
    region: regionSchema.optional(),
    moment: momentSchema.optional(),
  })
  .refine((v) => !(v.region && v.moment), 'Choose a region or a video frame.')
