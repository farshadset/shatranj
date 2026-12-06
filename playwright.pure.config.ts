import { defineConfig } from '@playwright/test'

/**
 * The pure specs import functions from `src/lib` and never open a page, so they
 * need no dev server, no Supabase and no browser. Keeping them on their own
 * config is what lets CI run them without booting the whole stack.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*-pure.spec.ts',
  fullyParallel: true,
  workers: 2,
  reporter: 'list',
  timeout: 30_000,
})
