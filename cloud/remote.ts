import { z } from 'zod'
import { executeJob } from './runner.ts'

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error('Missing ' + name)
  return value
}
const role = required('JOB_ROLE')
if (role !== 'build' && role !== 'publish') throw new Error('Invalid role.')
const origin = new URL(required('SLOPWORKS_URL'))
if (origin.protocol !== 'https:') throw new Error('Use HTTPS for the Worker.')
const options: Parameters<typeof executeJob>[0] = {
  url: origin.origin,
  role,
  jobId: required('JOB_ID'),
  secret: required('RUNNER_SECRET'),
  token: required('PROJECT_TOKEN'),
  tokens: process.env.PROJECT_TOKENS
    ? z.record(z.string(), z.string()).parse(JSON.parse(process.env.PROJECT_TOKENS))
    : undefined,
  access: { id: required('ACCESS_CLIENT_ID'), secret: required('ACCESS_CLIENT_SECRET') },
}
for (const key of [
  'ACCESS_CLIENT_ID',
  'ACCESS_CLIENT_SECRET',
  'PROJECT_TOKEN',
  'PROJECT_TOKENS',
  'RUNNER_SECRET',
])
  delete process.env[key]
// The runner sends detailed errors to the private feed. Project output can
// contain private data, so keep it out of the public Actions or container log.
try {
  await executeJob(options)
} catch {
  console.error('Slopworks job failed. Check Activity in the private feed and runner settings.')
  process.exitCode = 1
}
