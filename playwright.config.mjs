import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  workers: 2,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  projects: (process.env.CHROMIUM_PATH ? ['chromium'] : ['chromium', 'firefox', 'webkit'])
    .map(browserName => ({ name: browserName, use: { browserName } })),
  webServer: { command: 'python3 -m http.server 4173 --bind 127.0.0.1', port: 4173 },
});
