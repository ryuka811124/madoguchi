import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against the stand-in org, on its own database and port so they never touch
 * the demo data in var/org.db. Uses the installed Chrome (set CHROME to another binary if needed).
 */
const PORT = 8018;
const env = "ORG_DB=var/e2e/org.db CONNECTED_APP=var/e2e/connected-app.json";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    viewport: { width: 1600, height: 900 },
    launchOptions: { executablePath: process.env.CHROME ?? "/usr/bin/google-chrome" },
  },
  webServer: {
    command: `${env} npx tsx standin/server/seed.ts && npm run build:web --silent && ${env} PORT=${PORT} npx tsx standin/server/main.ts`,
    url: `http://127.0.0.1:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
