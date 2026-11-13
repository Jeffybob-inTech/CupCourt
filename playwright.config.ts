import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  reporter: 'list',
  use: {
    ...devices['iPhone SE'],
    defaultBrowserType: 'chromium',
    viewport: { width: 375, height: 812 },
    baseURL: 'http://127.0.0.1:4397',
    launchOptions: {
      executablePath: process.env.CUP_COURT_CHROMIUM,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node --experimental-strip-types tests/e2e/guest-fixture.mts',
      url: 'http://127.0.0.1:4398/',
      timeout: 60_000,
    },
    {
      command: 'vite build --outDir .playwright-dist && vite preview --outDir .playwright-dist --host 127.0.0.1 --port 4397 --strictPort',
      env: { VITE_SUPABASE_URL: 'http://127.0.0.1:4398', VITE_SUPABASE_PUBLISHABLE_KEY: 'cup-court-local-fixture' },
      url: 'http://127.0.0.1:4397/',
      timeout: 60_000,
    },
  ],
});
