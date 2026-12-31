import type { Job } from './protocol.ts'
export function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}
export async function digest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}
export async function authorizedJob(job: Job, user: string, authorization?: string) {
  return job.digest
    ? user === 'sandbox' && !!authorization && (await digest(authorization.slice(7))) === job.digest
    : job.role === user
}
export const rejected = () => new Error('This action is no longer available.')
