// Expose only immutable public package downloads. Reconstruct the request to
// discard credentials, cookies and headers supplied by the isolated guest.
export function packageDownload(req: Pick<Request, 'method' | 'url'>) {
  const url = new URL(req.url)
  return (
    req.method === 'GET' &&
    url.origin === 'https://registry.npmjs.org' &&
    !url.search &&
    !url.username &&
    !url.password &&
    /^\/(?:@[\w.-]+\/)?[\w.-]+\/-\/[\w.+-]+\.tgz$/.test(url.pathname)
  )
}
