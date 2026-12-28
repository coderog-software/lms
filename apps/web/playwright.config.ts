import { defineConfig, devices } from '@playwright/test';

/** Runs against a started server with demo data: see docs/development.md. */
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  use: { trace: 'retain-on-failure', launchOptions: { executablePath: process.env.CHROME_PATH } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
