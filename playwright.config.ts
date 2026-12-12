import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  // Every profile/game action rewrites shared state in one Supabase database and
  // one in-memory store, so parallel workers race each other into lost updates.
  fullyParallel: false,
  // One test at a time on purpose, on top of `fullyParallel: false`: every one of
  // these opens a room and calls the RPCs against the one shared database, and a
  // fleet of them at once is what leaves PostgREST holding transactions whose
  // clients gave up on them minutes ago.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  // These tests drive the real Supabase-backed API, so registration plus a
  // two-player matchmaking flow regularly outlasts Playwright's 30s default.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://127.0.0.1:3001',
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'npm run dev',
      port: 3001,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
      // The signup form sends an SMS code; in tests it must not spend real
      // credit, and the code has to be readable, so the server echoes it
      // instead of sending it (inert when NODE_ENV=production).
      // The matchmaking ticket is five minutes in production; the tests that
      // watch one lapse would each wait that long, so they run on the old
      // minute instead. The expiry specs' ~110 second waits are written for
      // this value: raise it and they have to be raised with it.
      env: { PHONE_OTP_DEBUG: '1', MATCHMAKING_TICKET_SECONDS: '60' },
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
