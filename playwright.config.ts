import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  workers: process.env.CI ? 4 : undefined,
  timeout: 30_000,
  updateSnapshots: "none",
  snapshotPathTemplate:
    "{testDir}/baselines/{projectName}/{platform}/{testFilePath}/{arg}{ext}",
  projects: [
    {
      name: "behavior",
      testIgnore: "**/*.visual.spec.ts",
      use: { channel: process.env.PLAYWRIGHT_CHANNEL },
    },
    {
      name: "visual",
      testMatch: "**/*.visual.spec.ts",
      // Use the browser bundled with the pinned Playwright version. A locally
      // updated Chrome must not silently become the visual reference browser.
      use: { browserName: "chromium" },
      expect: { toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.2 } },
    },
  ],
  use: {
    baseURL: "http://127.0.0.1:4188",
    viewport: { width: 1440, height: 1080 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev -- --port 4188 --strictPort",
    url: "http://127.0.0.1:4188",
    reuseExistingServer: false,
  },
});
