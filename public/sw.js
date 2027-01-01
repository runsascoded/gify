// Service worker: only handles Web Share Target POSTs (e.g. Google Photos → Share → GIF; videos or audio). A static host
// can't receive the POST, so the shared videos are stashed in Cache Storage and the app is opened at
// `/?shared=<count>`, which picks them up. Every other request goes straight to the network.
const CACHE = 'gify-share'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'POST' || url.pathname !== '/share') return
  e.respondWith((async () => {
    const form = await e.request.formData()
    const files = form.getAll('video').filter(f => f instanceof File)
    const cache = await caches.open(CACHE)
    await Promise.all(files.map((file, i) => cache.put(`/shared/${i}`, new Response(file, {
      headers: { 'content-type': file.type, 'x-filename': encodeURIComponent(file.name) },
    }))))
    return Response.redirect(files.length ? `/?shared=${files.length}` : '/', 303)
  })())
})
