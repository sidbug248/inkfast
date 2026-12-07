import { spawn, execSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export type OwnServer = { url: string; folder: string; stop: () => Promise<void>; outsideCalls: () => string };

let count = 0;

/**
 * A server of its own with an empty desk, for tests about a real desk rather than Larkmoor. Its folder is
 * built here under test-results, and that folder is the only thing it ever deletes.
 */
export async function ownServer(port: number, name: string, extraEnv: Record<string, string> = {}): Promise<OwnServer> {
  count += 1;
  const folder = join("test-results", `own-server-${name}-${process.pid}-${count}`);
  rmSync(folder, { recursive: true, force: true });
  const log = join(folder, "outside-calls.log");
  const child = spawn(
    process.execPath,
    ["--require", join(process.cwd(), "tests", "support", "watch-outside-calls.cjs"), join("node_modules", "next", "dist", "bin", "next"), "start", "--port", String(port)],
    { env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", INKFAST_DATA_DIR: folder, INKFAST_WATCH_LOG: log, ...extraEnv }, stdio: "ignore" },
  );
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 150; i += 1) {
    try {
      if ((await fetch(`${url}/verify/nothing/proof.json`)).status === 404) break;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return {
    url,
    folder,
    outsideCalls: () => readFileSync(log, "utf8").trim(),
    stop: async () => {
      try {
        if (process.platform === "win32") execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" });
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      // Windows can hold a file for a moment after the server stops, so the delete tries again before giving up.
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
