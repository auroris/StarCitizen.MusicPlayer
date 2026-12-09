// The browser tests (test/browser/, docs/developing.md "Browser tests"): the
// built web player in Chromium and Firefox, and the desktop app, opened on a
// made-up archive. On Linux the desktop app needs a display: run under
// xvfb-run -a.
//
//   npm run test:browser                       builds, then runs every test
//   npx playwright test --project=chromium     one browser, on the last build
//
// The web player is served from dist/web (serve.js); the local catalog server
// (server.ts) runs on the same archive's exported catalog (serve-local.js).
import { defineConfig, devices } from "@playwright/test";

// Not 4190: Firefox refuses that port (ManageSieve, one of the Fetch
// standard's "bad ports") and shows its network error page instead.
const PORT = Number(process.env.SC_BROWSER_PORT ?? 4280);
// The local catalog server (server.ts) on the same made-up archive.
export const LOCAL_PORT = PORT + 1;
export default defineConfig({
  // The flows in test/browser, and the component pages' specs, each in its
  // component's folder (test/browser/component-page.js).
  testDir: ".",
  testMatch: ["test/browser/**/*.spec.js", "src/ui/**/*.spec.ts"],
  outputDir: "test-results",
  globalSetup: "./test/browser/global-setup.js",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // In CI, "line" prints each failure as it happens, so a run cut short by
  // the job's time limit still says what went wrong.
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1400, height: 900 },
    trace: "off",
  },
  webServer: [
    {
      command: `node test/browser/serve.js --port ${PORT}`,
      url: `http://127.0.0.1:${PORT}/index.html`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `node test/browser/serve-local.js --port ${LOCAL_PORT}`,
      url: `http://127.0.0.1:${LOCAL_PORT}/index.html`,
      reuseExistingServer: !process.env.CI,
    },
  ],
  projects: [
    // The desktop app, which launches itself (desktop.spec.js).
    { name: "desktop", testMatch: "test/browser/desktop.spec.js" },
    {
      name: "chromium",
      testIgnore: "test/browser/desktop.spec.js",
      use: {
        ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 },
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] },
      },
    },
    {
      name: "firefox",
      testIgnore: "test/browser/desktop.spec.js",
      use: {
        ...devices["Desktop Firefox"], viewport: { width: 1400, height: 900 },
        launchOptions: {
          firefoxUserPrefs: { "media.autoplay.default": 0, "media.autoplay.blocking_policy": 0, "media.volume_scale": "0.0" },
        },
      },
    },
  ],
});
