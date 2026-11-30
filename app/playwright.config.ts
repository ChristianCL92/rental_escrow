import { defineConfig, devices } from "@playwright/test";

/** Tests that need the demo wallet switched on, and their server. */
const DEMO_WALLET_TESTS = "demo-wallet/**/*.spec.ts";
const DEMO_WALLET_URL = "http://localhost:3100";
const DEMO_WALLET_PROJECT = "demo-wallet";

/**
 * The project names given with --project, or null when the run has no
 * --project filter and so runs every project.
 */
const selectedProjects = (argv: string[]): string[] | null => {
  const names: string[] = [];
  let filtered = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--project=")) {
      filtered = true;
      names.push(arg.slice("--project=".length));
    } else if (arg === "--project") {
      filtered = true;
      while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) {
        names.push(argv[++i]);
      }
    }
  }
  return filtered ? names : null;
};

const selected = selectedProjects(process.argv);
const runsDemoWallet =
  selected === null ||
  selected.some((name) => name.toLowerCase() === DEMO_WALLET_PROJECT);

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
      name: DEMO_WALLET_PROJECT,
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
    ...(runsDemoWallet
      ? [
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
        ]
      : []),
  ],
});
