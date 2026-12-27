// Service worker: only handles Web Share Target POSTs (e.g. Google Photos → Share → GIF). A static host
// can't receive the POST, so the shared video is stashed in Cache Storage and the app is opened at
// `/?shared=1`, which picks it up. Every other request goes straight to the network.
const CACHE = 'gify-share'
const KEY = '/shared-video'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'POST' || url.pathname !== '/share') return
  e.respondWith((async () => {
    const form = await e.request.formData()
    const file = form.getAll('video').find(f => f instanceof File)
    if (file) {
      const cache = await caches.open(CACHE)
      await cache.put(KEY, new Response(file, {
        headers: { 'content-type': file.type, 'x-filename': encodeURIComponent(file.name) },
      }))
    }
    return Response.redirect(file ? '/?shared=1' : '/', 303)
  })())
})
