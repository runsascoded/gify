import { Readable } from 'node:stream'
import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { proxyMedia } from './server/gphotos-media'

/** Static pages Cloudflare Pages serves without the `.html` (`public/privacy.html` at `/privacy`). */
const PAGES = ['/privacy', '/bench']

/** The Pages Functions under functions/api, and Pages' extensionless URLs, for the dev and preview servers. */
function api(): Plugin {
  const handle: Connect.NextHandleFunction = (req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path && PAGES.includes(path)) {
      req.url = `${path}.html`
      return next()
    }
    if (!req.url?.startsWith('/api/gphotos-media?')) return next()
    const request = new Request(new URL(req.url, 'http://localhost'), { headers: { authorization: req.headers.authorization ?? '' } })
    proxyMedia(request).then(r => {
      res.statusCode = r.status
      r.headers.forEach((v, k) => res.setHeader(k, v))
      if (r.body) Readable.fromWeb(r.body).pipe(res)
      else res.end()
    }, next)
  }
  return {
    name: 'gify-api',
    configureServer: server => { server.middlewares.use(handle) },
    configurePreviewServer: server => { server.middlewares.use(handle) },
  }
}

export default defineConfig({
  plugins: [react(), api()],
  worker: {
    format: 'es',
  },
  build: {
    // `bench.html`: a read / decode benchmark, for telling slow file reads from slow decoding on a device.
    rollupOptions: { input: { main: 'index.html', bench: 'bench.html' } },
  },
  // Pre-bundle deps that are only imported lazily (worker, dynamic import), so the dev server doesn't
  // discover them mid-session and force a page reload.
  optimizeDeps: {
    include: ['gifenc', 'mediabunny'],
  },
  server: {
    port: 3481,
    host: true,
    // Accept any Host header: the dev server is only exposed on a trusted tailnet, reached by bare
    // MagicDNS name, which no allowlist can cover.
    allowedHosts: true,
  },
})
