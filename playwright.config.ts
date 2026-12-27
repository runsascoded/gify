import { defineConfig, devices } from '@playwright/test'

// E2E encode suite, against the production bundle (`vite preview`). Runs in installed Google Chrome
// (`channel: 'chrome'`): Playwright's bundled Chromium lacks the proprietary H.264 / HEVC decoders.
const port = 3482

export default defineConfig({
  testDir: 'test',
  globalSetup: './test/global-setup.ts',
  timeout: 120_000,
  use: { baseURL: `http://localhost:${port}/` },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }],
  webServer: {
    command: `pnpm build && pnpm preview --port ${port} --strictPort`,
    url: `http://localhost:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
