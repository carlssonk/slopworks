import { existsSync, writeFileSync } from 'node:fs'
import { experimental_readRawConfig as read } from 'wrangler'

const path = 'wrangler.personal.jsonc'
if (existsSync(path)) {
  console.log('Keeping ' + path + '. Review the settings in cloud/personal.md.')
} else {
  const fresh = read({ config: 'wrangler.sandbox.jsonc' }).rawConfig
  const old = existsSync('wrangler.production.jsonc')
    ? read({ config: 'wrangler.production.jsonc' }).rawConfig
    : {}
  const host = old.routes
    ?.filter((r) => typeof r !== 'string')
    .find((r) => r.custom_domain)?.pattern
  fresh.routes = host ? old.routes : [{ pattern: 'reviews.example.com', custom_domain: true }]
  if (old.name) fresh.name = old.name
  const database = old.d1_databases?.find((db) => db.binding === 'DB')
  const bucket = old.r2_buckets?.find((b) => b.binding === 'MEDIA')
  if (database) fresh.d1_databases = [database]
  if (bucket) fresh.r2_buckets = [bucket]
  const vars = old.vars ?? {}
  fresh.vars = {
    SLOPWORKS_URL: 'https://' + (host ?? 'reviews.example.com'),
    ACCESS_TEAM: vars.ACCESS_TEAM ?? 'your-team',
    ACCESS_AUD: vars.ACCESS_AUD ?? 'owner-application-audience',
    OWNER_EMAIL: vars.OWNER_EMAIL ?? 'owner@example.com',
    GITHUB_APP_ID: vars.GITHUB_APP_ID ?? 'your-app-id',
  }
  writeFileSync(path, JSON.stringify(fresh, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log(
    'Created ' +
      path +
      '. Review the hostname, D1, R2, Access and GitHub App ID before deploying. See cloud/personal.md.',
  )
}
