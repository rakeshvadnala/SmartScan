import { defineConfig } from '@playwright/test';

// Uses an installed browser: BROWSER_CHANNEL=chrome, or msedge by default.
// BROWSER=firefox or webkit needs `npx playwright install firefox webkit` first.
const engine = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'firefox' | 'webkit';

// SITE_URL=https://host/path/ (with the last slash) tests a deployed site instead of the local build.
const site = process.env.SITE_URL;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  workers: 4,
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: site ?? 'http://localhost:4173',
    browserName: engine,
    channel: engine === 'chromium' ? (process.env.BROWSER_CHANNEL ?? 'msedge') : undefined,
    trace: 'retain-on-failure',
  },
  // Tests run against the production build, because that is what ships.
  webServer: site ? undefined : { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true },
});
