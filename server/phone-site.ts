import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'

// The same ignored configuration pins the owner and hostname at both ends.
// Loading settings alone never opens the listener.
export const siteFile = 'wrangler.phone.local.json'
export const phoneSite = z.object({
  SLOPWORKS_URL: z
    .url({ protocol: /^https$/ })
    .refine((value) => URL.canParse(value) && new URL(value).origin === value),
  ACCESS_TEAM: z.string().regex(/^[a-z0-9-]+$/),
  ACCESS_AUD: z.string().trim().min(1),
  OWNER_EMAIL: z.email(),
})
export type PhoneSite = z.infer<typeof phoneSite>

export function readPhoneSite(file = siteFile) {
  if (!existsSync(file)) return
  try {
    return z.object({ vars: phoneSite }).parse(JSON.parse(readFileSync(file, 'utf8'))).vars
  } catch {
    throw Error(
      'Invalid email sign-in settings in ' + file + '. Check the site and Access settings.',
    )
  }
}
