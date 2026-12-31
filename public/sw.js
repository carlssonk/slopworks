// No offline cache. Revoked devices must not be able to reopen review data.
self.addEventListener('push', (event) => {
  const { kind, id } = event.data?.json() ?? {}
  const messages = {
    question: 'Your coding agent has a question.',
    review: 'A change is ready for your review.',
    answer: 'Your coding agent replied.',
    failure: 'A task needs your attention.',
  }
  if (!Object.hasOwn(messages, kind) || !/^[a-f0-9-]{36}$/.test(id)) return
  const hash = kind === 'review' ? id : 'task/' + id
  event.waitUntil(
    self.registration.showNotification('Slopworks', {
      body: messages[kind],
      tag: hash,
      data: hash,
      icon: new URL('icon-192.png', self.registration.scope).pathname,
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const scope = self.registration.scope
  const url = new URL('#' + event.notification.data, scope).href
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const window of windows)
        if (new URL(window.url).pathname === new URL(scope).pathname) {
          try {
            await window.focus()
            window.postMessage({ open: event.notification.data })
            return
          } catch {
            /* The app may still be launching. Open the link below. */
          }
        }
      await self.clients.openWindow(url)
    })(),
  )
})
