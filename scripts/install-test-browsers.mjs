// Fetches the browsers the tests use into node_modules, inside this folder. Nothing global. Firefox and WebKit
// everywhere, and Chromium too off Windows, where the suite runs in it instead of Edge.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const result = spawnSync(process.execPath, [join("node_modules", "@playwright", "test", "cli.js"), "install", ...(process.platform === "win32" ? [] : ["chromium"]), "firefox", "webkit"], { stdio: "inherit", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: "0" } });
process.exit(result.status ?? 1);
