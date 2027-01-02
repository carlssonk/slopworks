// Prepare the separate /mac/ route without deploying or opening a listener.
import { existsSync, writeFileSync } from 'node:fs'
import { experimental_readRawConfig as read } from 'wrangler'
import { phoneSite, siteFile } from '../server/phone-site.ts'

const service = process.argv[2]
const source =
  process.argv[3] ??
  (existsSync('wrangler.personal.jsonc') ? 'wrangler.personal.jsonc' : 'wrangler.production.jsonc')
if (
  !service ||
  !/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(service) ||
  /^[-0]+$/.test(service)
)
  throw Error('Use pnpm phone:init <VPC service ID>. See docs/phone.md.')
if (!existsSync(source)) throw Error('Configure the hosted site first. See docs/phone.md.')
if (existsSync(siteFile)) throw Error('Keeping the existing ' + siteFile + '.')
const hosted = read({ config: source }).rawConfig
const domain = hosted.routes
  ?.filter((r) => typeof r !== 'string')
  .find((r) => r.custom_domain)?.pattern
// Pick only these four fields. In particular, never copy job or repository credentials.
const site = phoneSite.safeParse({ SLOPWORKS_URL: domain && 'https://' + domain, ...hosted.vars })
if (
  !domain ||
  !site.success ||
  site.data.SLOPWORKS_URL !== 'https://' + domain ||
  domain.endsWith('.example.com')
)
  throw Error('Check the site address, custom domain and owner Access settings in ' + source + '.')
const settings = read({ config: 'wrangler.phone.jsonc' }).rawConfig
settings.routes = [domain + '/mac', domain + '/mac/*']
settings.vars = site.data
settings.vpc_services = [{ binding: 'MAC', service_id: service }]
writeFileSync(siteFile, JSON.stringify(settings, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
console.log(
  'Prepared ' + siteFile + '. Review it before running pnpm phone:deploy. Access is still off.',
)
