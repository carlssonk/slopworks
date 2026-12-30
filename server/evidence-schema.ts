import { z } from 'zod'
import { argv } from './contract.ts'

export const proposal = z.strictObject({
  claim: z.string().trim().min(1).max(600),
  command: argv.optional(),
  compare: z.boolean().optional(),
})
// Keep malformed metadata out of the candidate and never attempt its command.
// null is a transport marker for an invalid optional check, undefined for absent.
export function optionalProposal(value: unknown) {
  if (value === undefined) return
  return proposal.safeParse(value).data ?? null
}

export function proposalFile(text: string | undefined) {
  if (text === undefined) return
  try {
    return optionalProposal(JSON.parse(text))
  } catch {
    return null
  }
}

export const result = z.strictObject({
  status: z.enum(['passed', 'failed', 'skipped', 'unavailable', 'observed']),
  value: z.string().max(80).optional(),
  exit: z.number().int().optional(),
  detail: z.string().max(1200).optional(),
})
export const verification = z.strictObject({
  media: z.enum(['none', 'stills', 'recording']),
  observations: z
    .array(
      z.strictObject({
        source: z.enum(['Project', 'Slopworks', 'Agent', 'Owner']),
        label: z.string().min(1).max(400),
        before: result.optional(),
        after: result.optional(),
      }),
    )
    .max(200),
  tests: z.array(z.string().max(400)).max(100),
  manual: z.string().max(512).optional(),
  navigation: z.array(z.string().max(760)).max(12).optional(),
})
