// Refreshes the images in screenshots/. Kept out of npm test because it rewrites tracked files.
import { spawnSync } from "node:child_process";

const { status } = spawnSync("npx playwright test tests/screenshots.spec.ts tests/screenshots-rescue.spec.ts", {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, INKFAST_SCREENSHOTS: "1" },
});
process.exit(status ?? 1);
