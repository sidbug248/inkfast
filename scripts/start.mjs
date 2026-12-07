// npm start, and the double-click launcher: one step from a fresh copy to a running desk.
// Serves the production build, which is what the tests check, and it's fast to click around.
// The desk answers on this computer only, unless you ask otherwise:
//
//   --open             opens the browser once the desk is ready. start-inkfast.cmd does.
//   --share            opens a second, verify-only door on your network.
//   --desk-on-network  puts the whole desk on your network for 30 minutes, for a short test on a phone. No logins
//                      protect it, so it goes back to this computer only when the time is up.
import { execSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { openDoor } from "./share-door.mjs";
import { envOf } from "../src/lib/env.mjs";

// Inkfast stores its data with the SQLite built into Node, and it's tested on Node 24.
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.error(`
Inkfast needs Node.js 24 or newer. This computer has ${process.version}. Get the latest from https://nodejs.org, then try again.
`);
  process.exit(1);
}

const PORT = Number(envOf("PORT")) || 3000;
const DOOR_PORT = PORT + 1;
const URL = `http://localhost:${PORT}`;
const openBrowser = process.argv.includes("--open");
const share = process.argv.includes("--share");
const deskOnNetwork = process.argv.includes("--desk-on-network");
const lanAddress = Object.values(networkInterfaces())
  .flat()
  .find((net) => net && net.family === "IPv4" && !net.internal)?.address;
const doorUrl = `http://${lanAddress ?? "localhost"}:${DOOR_PORT}`;
// How long the whole desk stays on the network. INKFAST_DESK_ON_NETWORK_MINUTES only exists so the tests needn't wait half an hour.
const networkMinutes = Number(envOf("DESK_ON_NETWORK_MINUTES")) > 0 ? Number(envOf("DESK_ON_NETWORK_MINUTES")) : 30;
const networkUntil = new Date(Date.now() + networkMinutes * 60000);
const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  INKFAST_URL: envOf("URL") ?? (share ? doorUrl : URL),
  ...(share ? { INKFAST_SHARE_URL: doorUrl } : {}),
  ...(deskOnNetwork ? { INKFAST_DESK_ON_NETWORK: "1", INKFAST_DESK_ON_NETWORK_UNTIL: networkUntil.toISOString() } : {}),
};
const windows = process.platform === "win32";
const nextBin = join("node_modules", "next", "dist", "bin", "next");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const quiet = (command) => {
  try {
    return execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

/** The only true test: try to claim the port. Listing tools can miss a listening server on Windows. */
const portIsFree = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(PORT);
  });

/** Every node process as [id, command line]. Inline, not a script file, so PowerShell's script block doesn't apply. */
function nodeProcesses() {
  const listing = windows
    ? (spawnSync(
        "powershell",
        ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter 'Name=''node.exe''' | ForEach-Object { [string]$_.ProcessId + ' ' + $_.CommandLine }"],
        { encoding: "utf8" },
      ).stdout ?? "")
    : quiet("ps -axo pid=,command=");
  return listing
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((match) => [match[1], match[2]]);
}

/** A Next server on our port: it names the port, or names none and so takes the default of 3000. */
function isNextServerOnPort(command) {
  if (!/\bnext(?:["']|\.cmd)?\s+(?:start|dev)\b/i.test(command)) return false;
  const named = command.match(/(?:--port|-p)[\s=]+(\d+)/);
  return named ? Number(named[1]) === PORT : PORT === 3000;
}

/** Whatever the system can say about the port, for a clear message when the holder isn't a Next server. */
function portOwnerHint() {
  if (!windows) return quiet(`lsof -nP -i tcp:${PORT} -sTCP:LISTEN`);
  const row = new RegExp(`^\\s*TCP\\s+\\S+:${PORT}\\s+.*\\s(\\d+)\\s*$`);
  const id = quiet("netstat -ano")
    .split(/\r?\n/)
    .map((line) => line.match(row)?.[1])
    .find((found) => found && found !== "0");
  return id ? quiet(`tasklist /FI "PID eq ${id}" /FO LIST`).split(/\r?\n/)[0] : "";
}

/** Stops an old Next server on our port. Anything else on it isn't ours to stop, so it's reported instead. */
async function freePort() {
  if (await portIsFree()) return;

  const old = nodeProcesses().filter(([id, command]) => id !== String(process.pid) && isNextServerOnPort(command));
  for (const [id] of old) {
    if (windows) quiet(`taskkill /PID ${id} /T /F`);
    else quiet(`kill ${id}`);
  }
  if (old.length) console.log(`Stopped an old server on port ${PORT}.`);

  for (let i = 0; i < 20; i += 1) {
    if (await portIsFree()) return;
    await wait(250);
  }

  const hint = portOwnerHint();
  stop(
    `Port ${PORT} is in use by another program, so Inkfast can't start.\n` +
      (hint ? `That program is: ${hint}\n` : "Windows didn't say which program it is.\n") +
      "Inkfast won't close it for you, in case it's something you need. Close that program, or restart your computer, then try again.",
  );
}

const newest = (path) => {
  const info = statSync(path);
  if (!info.isDirectory()) return info.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name))));
};

/** A build is only needed when something changed, so a second start takes moments. */
function buildIsCurrent() {
  const marker = join(".next", "BUILD_ID");
  if (!existsSync(marker)) return false;
  const inputs = ["src", "data", "public", "next.config.ts", "package-lock.json"];
  return statSync(marker).mtimeMs > Math.max(...inputs.map(newest));
}

function run(command, failure) {
  const result = spawnSync(command, { stdio: "inherit", env, shell: true });
  if (result.status !== 0) stop(failure);
}

function launchBrowser() {
  const command = windows ? `start "" "${URL}"` : process.platform === "darwin" ? `open "${URL}"` : `xdg-open "${URL}"`;
  spawnSync(command, { stdio: "ignore", shell: true });
}

async function waitUntilReady() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/icon.svg`)).ok) return true;
    } catch {
      // Not listening yet.
    }
    await wait(500);
  }
  return false;
}

await freePort();

if (!existsSync(nextBin)) {
  console.log("First run. Installing what Inkfast needs into this folder. This takes about a minute.");
  // With a lockfile, npm ci installs exactly the versions it names, so every copy runs what was tested.
  run(existsSync("package-lock.json") ? "npm ci" : "npm install", "The install didn't finish. Check your internet connection, then try again.");
}

if (buildIsCurrent()) {
  console.log("The desk is already built.");
} else {
  console.log("Preparing the desk. This takes about 30 seconds.");
  run(`"${process.execPath}" "${nextBin}" build`, "The desk couldn't be built. The error above says why.");
}

// The desk itself always answers on this computer only. --desk-on-network adds a second way in from the network,
// below, which closes by itself, so nothing about the desk has to restart when the time is up.
const server = spawn(process.execPath, [nextBin, "start", "--port", String(PORT), "--hostname", "127.0.0.1"], { stdio: "inherit", env });
server.on("exit", (code) => {
  if (code) stop("The server stopped with an error. The message above says why.");
  process.exit(0);
});

/**
 * Passes everything from this computer's network address through to the desk, until the time is up. Then it
 * closes, and so does every connection still open through it, so a phone left on a page can't keep using it.
 */
function openNetworkWay(address) {
  const sockets = new Set();
  const way = createServer((socket) => {
    const desk = connect(PORT, "127.0.0.1");
    sockets.add(socket).add(desk);
    const end = () => {
      socket.destroy();
      desk.destroy();
      sockets.delete(socket);
      sockets.delete(desk);
    };
    socket.on("error", end).on("close", end);
    desk.on("error", end).on("close", end);
    socket.pipe(desk).pipe(socket);
  });
  return new Promise((resolve, reject) => {
    way.once("error", reject);
    way.listen(PORT, address, () => {
      const close = () => {
        way.close();
        for (const socket of sockets) socket.destroy();
        console.log("\nTime's up: the desk is back on this computer only. Nobody on your network can reach it now.\n");
      };
      setTimeout(close, Math.max(0, networkUntil.getTime() - Date.now())).unref();
      resolve(way);
    });
  });
}

const clock = (date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date);

if (await waitUntilReady()) {
  // A moment's wait, so a server that failed right after starting can't be reported as running.
  await wait(1500);
  if (share) {
    await openDoor({ port: DOOR_PORT, deskPort: PORT });
    console.log(`\nVerify links are open on your network at ${doorUrl}. Only verify pages get through. The desk stays on this computer.`);
  }
  if (deskOnNetwork) {
    if (!lanAddress) console.log("\nThis computer isn't on a network right now, so the desk stays on this computer only.");
    else {
      try {
        await openNetworkWay(lanAddress);
        console.log(
          `\nWarning: the whole desk is on your network at http://${lanAddress}:${PORT} until ${clock(networkUntil)}. Anyone on your network can read and sign on this desk until then, because there are no logins. Then it goes back to this computer only. To stop sooner, close this window.`,
        );
      } catch {
        console.log(`\nPort ${PORT} is already in use on your network address, so the desk stays on this computer only.`);
      }
    }
  }
  console.log(`\nReceipts is running at ${URL}`);
  console.log("Keep this window open while you use it. Close the window to stop Inkfast.\n");
  if (openBrowser) launchBrowser();
} else {
  console.error(`\nThe server started but ${URL} isn't answering. The messages above may say why.\n`);
}
