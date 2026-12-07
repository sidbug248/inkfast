import { spawn, execSync, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { doorAllows } from "../scripts/share-door.mjs";

// The real launcher, end to end, with its own ports and its own folder. Cleanup deletes only that folder.
const DESK = 3121;
const DOOR = DESK + 1;
const folder = join("test-results", "share-door");

const lanAddress = () =>
  Object.values(networkInterfaces())
    .flat()
    .find((net) => net && net.family === "IPv4" && !net.internal)?.address;

let child: ChildProcess | null = null;
let output = "";

async function launch(...flags: string[]) {
  return launchWith({}, ...flags);
}

async function launchWith(extra: Record<string, string>, ...flags: string[]) {
  output = "";
  child = spawn(process.execPath, [join("scripts", "start.mjs"), ...flags], {
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", INKFAST_DATA_DIR: folder, INKFAST_PORT: String(DESK), ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (data) => (output += String(data)));
  child.stderr?.on("data", (data) => (output += String(data)));
  for (let i = 0; i < 200 && !output.includes("is running at"); i += 1) await new Promise((resolve) => setTimeout(resolve, 200));
  expect(output, "the launcher says it's running").toContain("is running at");
}

function stop() {
  if (!child?.pid) return;
  try {
    execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: "ignore" });
  } catch {
    // Already gone.
  }
  child = null;
}

test.beforeEach(() => rmSync(folder, { recursive: true, force: true }));
test.afterEach(async () => {
  stop();
  await new Promise((resolve) => setTimeout(resolve, 500));
  rmSync(folder, { recursive: true, force: true });
});

const reachable = async (address: string) => {
  try {
    await fetch(address, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
};

test("the door's list: verify pages and their assets only, however the path is dressed up", () => {
  for (const [method, path] of [
    ["GET", "/verify/r-1038"],
    ["GET", "/verify/r-1038?fp=abc"],
    ["HEAD", "/verify/r-1038"],
    ["GET", "/verify/r-1038/proof.json"],
    ["GET", "/verify/r-1038/opengraph-image"],
    ["GET", "/verify/r-1038/opengraph-image-abc123?x=1"],
    ["GET", "/_next/static/chunks/main-abc.js"],
    ["GET", "/fonts/atkinson-next-latin.woff2"],
    ["GET", "/icon.svg"],
  ] as const) {
    expect(doorAllows(method, path), `${method} ${path}`).toBe(true);
  }
  for (const [method, path] of [
    ["GET", "/"],
    ["GET", "/setup"],
    ["GET", "/costs"],
    ["GET", "/policy"],
    ["GET", "/receipts/r-1038"],
    ["GET", "/api/desk/files/abc"],
    ["POST", "/verify/r-1038"],
    ["POST", "/api/desk/backup"],
    ["DELETE", "/verify/r-1038"],
    ["GET", "/verify/../setup"],
    ["GET", "/verify/%2e%2e/setup"],
    ["GET", "/verify/r-1038/../../setup"],
    ["GET", "/verify//setup"],
    ["GET", "/_next/static/../../setup"],
    ["GET", "/_next/static/%2e%2e/setup"],
    ["GET", "/_next/data/x/y.json"],
    ["GET", "/_next/image?url=/setup"],
    ["GET", "/fonts/../setup"],
    ["GET", "/verify/r-1038/edit"],
    ["GET", "/verify\\..\\setup"],
  ] as const) {
    expect(doorAllows(method, path), `${method} ${path}`).toBe(false);
  }
});

test("by default the desk answers on this computer and nowhere else", async () => {
  await launch();
  expect(await reachable(`http://127.0.0.1:${DESK}/`)).toBe(true);
  expect(await reachable(`http://localhost:${DESK}/`)).toBe(true);
  expect(await reachable(`http://127.0.0.1:${DOOR}/`)).toBe(false);
  const lan = lanAddress();
  test.skip(!lan, "This computer has no network address to try.");
  expect(await reachable(`http://${lan}:${DESK}/`)).toBe(false);
});

test("a made-up web address pointed at this computer gets nothing", async () => {
  await launch();
  const { request } = await import("node:http");
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: DESK, path: "/setup", headers: { host: "evil.example" } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
  expect(status).toBe(403);
});

test("--share opens a verify-only door: the page and its proof work through it, and the desk doesn't", async ({ browser }) => {
  await launch("--share");
  const desk = `http://127.0.0.1:${DESK}`;
  const door = `http://127.0.0.1:${DOOR}`;
  expect(output).toContain("Only verify pages get through");

  await fetch(`${desk}/api/desk/viewing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewing: "demo" }) });
  expect((await fetch(`${desk}/`)).status).toBe(200);

  const context = await browser.newContext();
  const page = await context.newPage();
  const failed: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("favicon")) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(`${door}/verify/r-1038`, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  await expect(page.getByTestId("seal")).toBeVisible();
  expect(failed).toEqual([]);
  await context.close();

  const proof = await fetch(`${door}/verify/r-1038/proof.json`);
  expect(proof.status).toBe(200);
  expect(((await proof.json()) as { rechecked: { ok: boolean } }).rechecked.ok).toBe(true);
  expect((await fetch(`${door}/verify/r-1038/opengraph-image`)).status).toBe(200);

  for (const path of ["/", "/setup", "/costs", "/policy", "/receipts/r-1038", "/api/desk/backup"]) {
    expect((await fetch(`${door}${path}`)).status, path).toBe(403);
  }
  const write = await fetch(`${door}/api/desk/demo/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  expect(write.status).toBe(403);
  const sneaky = await fetch(`${door}/verify/r-1038`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  expect(sneaky.status).toBe(403);

  // The copied link now points at the door, so it opens for whoever receives it.
  const desktop = await browser.newContext();
  const deskPage = await desktop.newPage();
  await deskPage.goto(`${desk}/receipts/r-1038`, { waitUntil: "networkidle" });
  await expect(deskPage.getByTestId("share-note")).toContainText("open for anyone on your network");
  await desktop.close();
});

test("--desk-on-network says plainly what it's doing, and for how long", async () => {
  await launch("--desk-on-network");
  const lan = lanAddress();
  test.skip(!lan, "This computer has no network address to try.");
  expect(output).toContain("Anyone on your network can read and sign on this desk until then");
  expect(output).toMatch(/until \d{1,2}:\d{2} (AM|PM)\./);
  expect(await reachable(`http://${lan}:${DESK}/`)).toBe(true);
});

test("--desk-on-network closes by itself when the time is up, and the desk carries on on this computer", async () => {
  const lan = lanAddress();
  test.skip(!lan, "This computer has no network address to try.");
  // Six seconds instead of thirty minutes. Only the length changes.
  await launchWith({ INKFAST_DESK_ON_NETWORK_MINUTES: "0.1" }, "--desk-on-network");
  expect(await reachable(`http://${lan}:${DESK}/`)).toBe(true);
  for (let i = 0; i < 60 && !output.includes("Time's up"); i += 1) await new Promise((resolve) => setTimeout(resolve, 250));
  expect(output).toContain("Time's up: the desk is back on this computer only.");
  expect(await reachable(`http://${lan}:${DESK}/`)).toBe(false);
  const home = await fetch(`http://127.0.0.1:${DESK}/setup`);
  expect(home.status).toBe(200);
  // The notice goes with it: no screen says the desk is on the network once it isn't.
  expect(await home.text()).not.toContain("Whole desk on your network");
});

test("without --share, the desk says who a copied link will open for", async ({ page }) => {
  await launch();
  await fetch(`http://127.0.0.1:${DESK}/api/desk/viewing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewing: "demo" }) });
  await page.goto(`http://127.0.0.1:${DESK}/receipts/r-1038`, { waitUntil: "networkidle" });
  await expect(page.getByTestId("share-note")).toContainText("This link opens on this computer.");
});

test("the Setup switch opens the same verify-only door, every screen says so while it's on, and off closes it", async ({ browser }) => {
  const lan = lanAddress();
  test.skip(!lan, "This computer has no network address to share on.");
  await launch();
  const desk = `http://127.0.0.1:${DESK}`;
  const door = `http://127.0.0.1:${DOOR}`;
  await fetch(`${desk}/api/desk/viewing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ viewing: "demo" }) });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${desk}/setup`, { waitUntil: "networkidle" });
  const toggle = page.getByRole("switch", { name: /Share verify links/ });
  // Off by default, and nothing is listening.
  await expect(toggle).not.toBeChecked();
  await expect(page.getByTestId("sharing-status")).toHaveText("Off. A verify link opens only on this computer.");
  await expect(page.getByTestId("sharing-on")).toHaveCount(0);
  expect(await reachable(`${door}/verify/r-1038`)).toBe(false);

  // The switch turns once the door is really open.
  await page.locator("label.toggle", { has: page.locator("[data-sharing-toggle]") }).click();
  await expect(page.getByTestId("sharing-status")).toContainText(`Verify links open for anyone on your network at http://${lan}:${DOOR}.`);
  await expect(toggle).toBeChecked();
  // Every desk screen says so, with a word and a shape.
  for (const path of ["/", "/receipts/r-1038", "/rescue"]) {
    await page.goto(`${desk}${path}`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("sharing-on")).toHaveText(`Sharing on. Verify links are open on your network at http://${lan}:${DOOR}. Only verify pages get through. Sharing is in Setup`);
    await expect(page.getByTestId("sharing-on").locator("svg")).toHaveCount(1);
  }
  await expect(page.getByTestId("share-note")).toHaveCount(0);
  await page.goto(`${desk}/receipts/r-1038`, { waitUntil: "networkidle" });
  await expect(page.getByTestId("share-note")).toContainText("open for anyone on your network");

  // The same limits as --share: verify pages through, nothing else, no writes.
  const shared = await fetch(`${door}/verify/r-1038`);
  expect(shared.status).toBe(200);
  // A link preview loads its picture from the door too, not from this computer's own address.
  expect(await shared.text()).toContain(`content="http://${lan}:${DOOR}/verify/r-1038/opengraph-image"`);
  for (const path of ["/", "/setup", "/receipts/r-1038", "/api/desk/backup"]) expect((await fetch(`${door}${path}`)).status, path).toBe(403);
  expect((await fetch(`${door}/api/desk/share`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: false }) })).status).toBe(403);
  // Another website can't flip it from the browser either.
  const forged = await fetch(`${desk}/api/desk/share`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ on: false }) });
  expect(forged.status).toBe(403);

  await page.goto(`${desk}/setup`, { waitUntil: "networkidle" });
  await page.locator("label.toggle", { has: page.locator("[data-sharing-toggle]") }).click();
  await expect(page.getByTestId("sharing-status")).toHaveText("Off. A verify link opens only on this computer.");
  await expect(page.getByTestId("sharing-on")).toHaveCount(0);
  expect(await reachable(`${door}/verify/r-1038`)).toBe(false);
  await context.close();
});

test("after a restart, sharing starts off again", async () => {
  const lan = lanAddress();
  test.skip(!lan, "This computer has no network address to share on.");
  await launch();
  const desk = `http://127.0.0.1:${DESK}`;
  const on = await fetch(`${desk}/api/desk/share`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: true }) });
  expect(on.status).toBe(200);
  expect(await reachable(`http://127.0.0.1:${DOOR}/verify/r-1038`)).toBe(true);
  stop();
  await new Promise((resolve) => setTimeout(resolve, 800));
  await launch();
  expect(await reachable(`http://127.0.0.1:${DOOR}/verify/r-1038`)).toBe(false);
  const setup = await (await fetch(`${desk}/setup`)).text();
  expect(setup).toContain("Off. A verify link opens only on this computer.");
});

test("--desk-on-network puts a warning on every desk screen", async ({ page }) => {
  await launch("--desk-on-network");
  await page.goto(`http://127.0.0.1:${DESK}/setup`, { waitUntil: "networkidle" });
  await expect(page.getByTestId("desk-on-network")).toHaveText(/^Whole desk on your network until \d{1,2}:\d{2} (AM|PM)\. Anyone on your network can read and sign here until then, because there are no logins\. Then it goes back to this computer only\. To stop sooner, close Inkfast\.$/);
});

test("with --share, Setup shows sharing on and says how to turn it off", async ({ page }) => {
  await launch("--share");
  await page.goto(`http://127.0.0.1:${DESK}/setup`, { waitUntil: "networkidle" });
  await expect(page.getByRole("switch", { name: /Share verify links/ })).toBeChecked();
  await expect(page.getByRole("switch", { name: /Share verify links/ })).toBeDisabled();
  await expect(page.getByTestId("sharing-status")).toContainText("On, because Inkfast was started with --share.");
  await expect(page.getByTestId("sharing-on")).toBeVisible();
});
