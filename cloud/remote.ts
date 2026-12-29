import { codexBuilder, commandBuilder } from '../server/builder.ts'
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
const command = process.env.SLOPWORKS_BUILDER
const options = {
  url: origin.origin,
  role: role as 'build' | 'publish',
  jobId: required('JOB_ID'),
  secret: required('RUNNER_SECRET'),
  token: required('PROJECT_TOKEN'),
  tokens: process.env.PROJECT_TOKENS ? JSON.parse(process.env.PROJECT_TOKENS) : undefined,
  access: { id: required('ACCESS_CLIENT_ID'), secret: required('ACCESS_CLIENT_SECRET') },
  builder:
    role !== 'build'
      ? undefined
      : command
        ? commandBuilder(command, process.env.SLOPWORKS_BUILDER_KEY)
        : process.env.CODEX_API_KEY
          ? codexBuilder(process.env.CODEX_API_KEY)
          : undefined,
}
for (const key of [
  'ACCESS_CLIENT_ID',
  'ACCESS_CLIENT_SECRET',
  'PROJECT_TOKEN',
  'PROJECT_TOKENS',
  'RUNNER_SECRET',
  'CODEX_API_KEY',
  'SLOPWORKS_BUILDER_KEY',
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
