import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { deskOnNetwork } from "../../src/lib/network";

// Small promises the tools make: nothing reports home while building or running, a first run installs exactly
// what the lockfile says, and the whole desk is never left on the network without an end time.
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };

test("build, dev and serve all run Next.js through the wrapper that turns its telemetry off", () => {
  expect(pkg.scripts.build).toBe("node scripts/next.mjs build");
  expect(pkg.scripts.dev).toBe("node scripts/next.mjs dev --hostname 127.0.0.1");
  expect(pkg.scripts.serve).toBe("node scripts/next.mjs start --hostname 127.0.0.1");
  // Asked through the wrapper, with telemetry not turned off around it, Next.js says it's off.
  const env = { ...process.env };
  delete env.NEXT_TELEMETRY_DISABLED;
  const said = spawnSync(process.execPath, ["scripts/next.mjs", "telemetry", "status"], { encoding: "utf8", env: { ...env, FORCE_COLOR: "0", NO_COLOR: "1" } });
  expect(said.status).toBe(0);
  // Colors are turned off and any left are stripped, so only the words are compared.
  expect(said.stdout.replace(/[[0-9;]*m/g, "")).toContain("Status: Disabled");
});

test("a first run installs exactly the lockfile's versions when there is a lockfile", () => {
  const start = readFileSync("scripts/start.mjs", "utf8");
  expect(start).toContain('run(existsSync("package-lock.json") ? "npm ci" : "npm install"');
});

test("the whole desk on the network needs an end time: without one, or with one that can't be read, it's off", () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK: "1" }, now)).toEqual({ on: false });
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK: "1", INKFAST_DESK_ON_NETWORK_UNTIL: "" }, now)).toEqual({ on: false });
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK: "1", INKFAST_DESK_ON_NETWORK_UNTIL: "soon" }, now)).toEqual({ on: false });
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK: "1", INKFAST_DESK_ON_NETWORK_UNTIL: "2026-11-29T11:59:00.000Z" }, now)).toEqual({ on: false });
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK: "1", INKFAST_DESK_ON_NETWORK_UNTIL: "2026-11-29T12:30:00.000Z" }, now)).toEqual({ on: true, until: "2026-11-29T12:30:00.000Z" });
  expect(deskOnNetwork({ INKFAST_DESK_ON_NETWORK_UNTIL: "2026-11-29T12:30:00.000Z" }, now)).toEqual({ on: false });
});
