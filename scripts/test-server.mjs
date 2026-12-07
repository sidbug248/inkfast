// Starts the production build for the tests, from an empty test data folder.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

// Always this one folder, named here. Never a path read from anywhere else.
rmSync("desk-data-test", { recursive: true, force: true });

const server = spawn(process.execPath, ["--require", join(process.cwd(), "tests", "support", "watch-outside-calls.cjs"), join("node_modules", "next", "dist", "bin", "next"), "start", "--port", "3100"], { stdio: "inherit", env: process.env });
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill());
