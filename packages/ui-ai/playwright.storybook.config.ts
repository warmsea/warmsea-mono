import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const runId = (process.env.WUI_AI_STORYBOOK_RUN_ID ??= randomUUID());
const artifacts = new URL(`./.artifacts/storybook/${runId}/`, import.meta.url);

export default defineConfig({
  testDir: './tests/storybook',
  outputDir: fileURLToPath(new URL('results/', artifacts)),
  testMatch: '**/*.storybook.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'never',
        outputFolder: fileURLToPath(new URL('report/', artifacts)),
      },
    ],
  ],
  use: {
    browserName: 'chromium',
    baseURL: process.env.WUI_AI_STORYBOOK_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    viewport: { width: 1100, height: 900 },
    locale: 'en-US',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'node scripts/storybook-server.mjs',
    cwd: fileURLToPath(new URL('./', import.meta.url)),
    wait: {
      stdout:
        /WUI_AI_STORYBOOK_URL=(?<wui_ai_storybook_url>http:\/\/127\.0\.0\.1:\d+)/,
    },
    stdout: 'pipe',
    reuseExistingServer: false,
  },
});
