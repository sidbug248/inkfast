import { defineConfig } from "@playwright/test";
import { pinnedLook } from "./tests/support/platform";

// The tests get their own data folder, separate from any real desk. Workers read this too.
process.env.INKFAST_DATA_DIR = "desk-data-test";

// Firefox and WebKit live inside node_modules (npm run test:browsers). Nothing is installed globally.
process.env.PLAYWRIGHT_BROWSERS_PATH = "0";

// Plain language is on for anyone new. Most tests check the exact wording of each field, so they run in a browser
// that has already chosen plain language off, on every address the tests open. The tests that start from an
// empty browser (stamp.spec.ts, "plain language is on for someone new") prove the default.
const PORTS = [3100, 3102, 3111, 3112, 3121, 3122, 3124, 3125, 3126, 3127, 3128, 3129, 3130, 3131, 3132, 3133, 3134, 3135, 3136, 3137];
const plainOff = { name: "receipts-demo-v1", value: JSON.stringify({ plain: false }) };
const storageState = {
  cookies: [],
  origins: PORTS.flatMap((port) => ["localhost", "127.0.0.1"].map((host) => ({ origin: `http://${host}:${port}`, localStorage: [plainOff] }))),
};

// On Windows, everything runs in the Edge already on this machine. Elsewhere it runs in Playwright's own Chromium
// (npm run test:browsers fetches it into node_modules) and the look tests are skipped (tests/support/platform.ts).
// The verify page's "any browser" promise also runs in Firefox and WebKit.
export default defineConfig({
  snapshotPathTemplate: "{snapshotDir}/{testFileDir}/{testFileName}-snapshots/{arg}{-snapshotSuffix}{ext}",
  projects: [
    pinnedLook ? { name: "edge", use: { channel: "msedge" }, testIgnore: /any-browser\.spec/ } : { name: "chromium", use: { browserName: "chromium" }, testIgnore: /any-browser\.spec/ },
    { name: "firefox", use: { browserName: "firefox" }, testMatch: /any-browser\.spec/ },
    { name: "webkit", use: { browserName: "webkit" }, testMatch: /any-browser\.spec/ },
  ],
  testDir: "./tests",
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3100",
    viewport: { width: 1280, height: 900 },
    storageState,
  },
  webServer: {
    command: "node scripts/test-server.mjs",
    url: "http://localhost:3100",
    // Never reuse a server: a leftover one serves an old build, and the tests would judge the wrong code.
    reuseExistingServer: false,
    env: { NEXT_TELEMETRY_DISABLED: "1", INKFAST_DATA_DIR: "desk-data-test" },
  },
});
