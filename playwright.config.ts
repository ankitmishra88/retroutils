import { defineConfig } from '@playwright/test'

const baseURL = process.env.BASE_URL || 'http://127.0.0.1:4179/retroutils/'

export default defineConfig({
  testDir: './tests',
  workers: 1, // Full-resolution iPhone conversions can need hundreds of MB each.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  use: { baseURL, actionTimeout: 15_000 },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command:
          'npm run ' +
          (process.env.CI ? 'preview' : 'dev') +
          ' -- --host 127.0.0.1 --port 4179 --strictPort',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
      },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        // Save WebP/AVIF to disk in the test profile so Playwright can read
        // the downloaded bytes, even if Firefox would open an internal viewer.
        launchOptions: { firefoxUserPrefs: { 'browser.download.viewableInternally.enabledTypes': '' } },
      },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
