import { defineConfig, devices } from "@playwright/test"
import path from "node:path"

/**
 * Phase 3 audit — regression smoke tests + mobile/tablet responsive pass.
 *
 * Targets the already-running production server (NODE_ENV=production, same
 * codebase as the current branch). We do NOT start our own server — set
 * E2E_PORT to point at the running instance.
 *
 * Auth: tests/e2e/global-setup.ts mints a real session cookie via the same
 * crypto path as app/auth/verify/route.ts and writes a Playwright storage
 * state file. Every project consumes that storage state.
 *
 * Three projects:
 *   - chromium      : 1440×900 desktop — runs the full smoke suite (baseline).
 *   - webkit-mobile : iPhone 13 emulation (390×844, touch, mobile UA) — runs
 *                     ONLY the responsive smoke spec. The other smoke specs
 *                     assume desktop-only UI (table columns, drawers) and are
 *                     out of scope for the mobile pass.
 *   - webkit-tablet : iPad Mini (768×1024, touch) — same scope as mobile.
 *
 * WebKit is used for the mobile/tablet projects because Safari on iOS is the
 * dominant mobile rendering engine; chromium-on-mobile-viewport misses
 * webkit-specific layout quirks.
 */
const PORT = process.env.E2E_PORT ?? "3001"
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  globalSetup: require.resolve("./tests/e2e/global-setup.ts"),
  use: {
    baseURL: BASE_URL,
    storageState: path.join(__dirname, "tests", "e2e", ".storage-state.json"),
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    // We never start the server ourselves; just point at the running one.
    command: "echo reusing existing server",
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 5_000,
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
    {
      name: "webkit-mobile",
      use: { ...devices["iPhone 13"] },
      testMatch: /smoke-responsive\.spec\.ts/,
    },
    {
      name: "webkit-tablet",
      use: { ...devices["iPad Mini"] },
      testMatch: /smoke-responsive\.spec\.ts/,
    },
  ],
})
