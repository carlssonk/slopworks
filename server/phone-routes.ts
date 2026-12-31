// The site and the Mac each restrict access to this small part of the local API.
// New desktop commands are private unless explicitly added here.
export function phoneOperation(method: string, path: string) {
  if (method === 'GET' || method === 'HEAD')
    return /^\/api\/(state|media\/[a-f0-9-]+\/[a-z0-9.-]+|runs\/[a-f0-9-]+\/head|phone\/notifications)$/.test(
      path,
    )
  return (
    method === 'POST' &&
    /^\/api\/(runs\/[a-f0-9-]+|tasks(?:\/[a-f0-9-]+)?|autopilot|phone\/(signout|notifications))$/.test(
      path,
    )
  )
}

export function phoneAsset(path: string) {
  return /^\/(?:assets\/[\w.-]+|index\.html|theme\.js|sw\.js|manifest\.webmanifest|icon-\d+\.png)?$/.test(
    path,
  )
}
