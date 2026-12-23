import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/** The demo preset's journey runs when its photos are there (photos.json, versioned). */
const PHOTOS = existsSync("demo/preset/photos.json");

/**
 * End-to-end test of the empty app and, once generated, the demo preset (`pnpm e2e`). It
 * starts its own demo server on port 3100, with its own build folder so it doesn't clobber
 * a running `next dev`, replaying the preset four times faster. Set E2E_URL to test a server that is already running
 * (`pnpm dev:mock`), and CHROMIUM_PATH to use a local Chromium.
 *
 * In CI it runs in Google Chrome (`channel: "chrome"`): the likeness check decodes the
 * demo's H.264 mp4s in the browser, a codec Playwright's own Chromium may not ship.
 * SwiftShader gives the face model a WebGL context on machines without a GPU.
 */
const PORT = 3100;
const external = process.env.E2E_URL;
const args = ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"];
const browser = process.env.CHROMIUM_PATH
  ? { launchOptions: { executablePath: process.env.CHROMIUM_PATH, args } }
  : process.env.CI
    ? { channel: "chrome", launchOptions: { args } }
    : { launchOptions: { args } };

export default defineConfig({
  testDir: "e2e",
  testMatch: PHOTOS ? ["demo.spec.ts", "photos.spec.ts"] : ["demo.spec.ts"],
  timeout: 300_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        ...browser,
      },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: `pnpm exec next dev --port ${PORT}`,
        url: `http://localhost:${PORT}`,
        env: { SOSIE_MOCK: "1", SOSIE_MOCK_SPEED: "0.25", NEXT_DIST_DIR: ".next-e2e" },
        timeout: 180_000,
        reuseExistingServer: !process.env.CI,
      },
});
