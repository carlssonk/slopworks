import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import ts from 'typescript'

function config(path: string) {
  const parsed = ts.parseConfigFileTextToJson(path, readFileSync(path, 'utf8'))
  if (parsed.error) throw new Error('Invalid JSONC in ' + path)
  return parsed.config
}

const path = 'wrangler.personal.jsonc'
if (existsSync(path)) {
  console.log('Keeping ' + path + '. Review the settings in cloud/personal.md.')
} else {
  const fresh = config('wrangler.sandbox.jsonc')
  const old = existsSync('wrangler.production.jsonc') ? config('wrangler.production.jsonc') : {}
  const host = old.routes?.find((r: { custom_domain?: boolean }) => r.custom_domain)?.pattern
  if (host) fresh.routes = old.routes
  else fresh.routes = [{ pattern: 'reviews.example.com', custom_domain: true }]
  if (old.name) fresh.name = old.name
  const database = old.d1_databases?.find((db: { binding: string }) => db.binding === 'DB')
  const bucket = old.r2_buckets?.find((b: { binding: string }) => b.binding === 'MEDIA')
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
