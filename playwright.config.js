const { defineConfig } = require('@playwright/test');

const windows = process.platform === 'win32';
module.exports = defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 50000,
  expect: { timeout: 12000 },
  use: {
    baseURL: 'http://localhost:5173',
    channel: windows ? 'chrome' : undefined,
  },
  webServer: [
    {
      command: windows ? 'gradlew.bat bootRun --no-daemon' : './gradlew bootRun --no-daemon',
      cwd: 'backend',
      url: 'http://127.0.0.1:8080/api/turn-credentials',
      env: { METERED_DOMAIN: '', METERED_SECRET_KEY: '', FRONTEND_URL: 'http://localhost:5173' },
      timeout: 150000,
    },
    {
      command: 'npm --prefix frontend run dev -- --strictPort',
      url: 'http://localhost:5173',
      env: { VITE_API_URL: '', VITE_WS_URL: '' },
      timeout: 60000,
    },
  ],
});
