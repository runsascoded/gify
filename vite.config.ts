import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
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
