import { defineConfig, devices } from "@playwright/test";

/** Tests that need the demo wallet switched on, and their server. */
const DEMO_WALLET_TESTS = "demo-wallet/**/*.spec.ts";
const DEMO_WALLET_URL = "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",

  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      testIgnore: DEMO_WALLET_TESTS,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chrome",
      testIgnore: DEMO_WALLET_TESTS,
      use: { ...devices["Pixel 5"] },
    },
    {
      // The demo wallet is behind NEXT_PUBLIC_DEMO_WALLET, which Next.js
      // reads at build time, so its tests get a server with it on.
      name: "demo-wallet",
      testMatch: DEMO_WALLET_TESTS,
      use: { ...devices["Desktop Chrome"], baseURL: DEMO_WALLET_URL },
    },
  ],
  webServer: [
    {
      command: "bun run dev",
      url: "http://localhost:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "bun run dev --port 3100",
      url: DEMO_WALLET_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_DEMO_WALLET: "on",
        NEXT_DIST_DIR: ".next-demo-wallet",
      },
    },
  ],
});
