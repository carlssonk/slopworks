import type { TestContext } from 'node:test'
import type { RequestListener } from 'node:http'
import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:https'

export async function phoneHTTPS(t: TestContext, root: string, handler: RequestListener) {
  const key = join(root, 'test-key.pem'),
    cert = join(root, 'test.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const proxy = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, handler)
  t.after(() => {
    proxy.close()
    proxy.closeAllConnections()
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const https = proxy.address()
  assert(https && typeof https !== 'string')
  const origin = 'https://127.0.0.1:' + https.port
  // Service workers require a trusted TLS connection. Trust this test
  // server's disposable certificate in this browser process only.
  const keyInfo = new X509Certificate(readFileSync(cert)).publicKey.export({
    type: 'spki',
    format: 'der',
  })
  const pin = createHash('sha256').update(keyInfo).digest('base64')
  return { origin, args: ['--ignore-certificate-errors-spki-list=' + pin] }
}
