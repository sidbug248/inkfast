// Runs Next.js with its telemetry off, the same on every computer: npm run build, dev and serve all come through
// here, so nothing reaches another server while building or running. npm start sets the same thing in start.mjs.
//
//   node scripts/next.mjs build
//   node scripts/next.mjs dev --hostname 127.0.0.1
import { spawn } from "node:child_process";
import { join } from "node:path";

const next = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
next.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill(signal));
