const CACHE_NAME = 'our-moments-shell-v3'
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
    )),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (
    request.method !== 'GET'
    || url.origin !== self.location.origin
    || url.pathname.startsWith('/api/')
    || url.pathname === '/game'
    || url.pathname.startsWith('/game/')
  ) return
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok && request.destination !== 'image' && request.destination !== 'video') {
        const copy = response.clone()
        void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
      }
      return response
    }).catch(async () => (await caches.match(request)) ?? (await caches.match('/'))),
  )
})

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (clients.some((client) => client.visibilityState === 'visible')) return

    let payload = {}
    try {
      const received = event.data?.json()
      payload = received && typeof received === 'object' ? received : {}
    } catch (error) {
      console.warn('Could not read the phone notification payload:', error)
    }
    const copy = {
      message: { title: 'New message', body: 'A friend sent you a message.' },
      like: { title: 'A new like', body: 'Someone liked one of your photos.' },
      comment: { title: 'A new comment', body: 'Someone commented on one of your photos.' },
    }[payload.kind] ?? { title: 'New activity', body: 'There is something new in Our Moments.' }

    await self.registration.showNotification(copy.title, {
      body: copy.body,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: `our-moments-${payload.id ?? Date.now()}`,
      data: { url: '/' },
      silent: false,
      renotify: false,
      vibrate: [100, 50, 100],
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if ('focus' in client) return client.focus()
    }
    return self.clients.openWindow(event.notification.data?.url ?? '/')
  })())
})
