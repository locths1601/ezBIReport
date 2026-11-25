import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const apiDll = existsSync('backend/Reporting.Api/bin/Debug/net10.0/Reporting.Api.dll')
  ? 'backend/Reporting.Api/bin/Debug/net10.0/Reporting.Api.dll'
  : '.local/verify-build/Debug/net10.0/Reporting.Api.dll';

export default defineConfig({
  testDir: './tests/e2e',
  // Fails fast with one clear message when a dev server from another mode is reused on these ports.
  globalSetup: './tests/e2e/global-setup.ts',
  workers: 1,
  timeout: 45_000,
  use: {
    browserName: 'chromium',
    channel: process.env.CI ? undefined : 'chrome',
    viewport: { width: 1440, height: 1080 },
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  outputDir: 'artifacts/e2e',
  webServer: [
    {
      command: `dotnet ${apiDll} --environment Development --Authentication:Mode Demo --Store:Mode Demo --urls http://127.0.0.1:5050 --Logging:LogLevel:Default Warning`,
      url: 'http://127.0.0.1:5050/health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    { command: 'npm run dev:studio', url: 'http://127.0.0.1:5173', reuseExistingServer: !process.env.CI },
    { command: 'npm run dev:host', url: 'http://127.0.0.1:5174', reuseExistingServer: !process.env.CI },
  ],
});
