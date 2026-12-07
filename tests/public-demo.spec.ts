import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// The public sample, as it would run on the web: Larkmoor only, answering to any address, and changing nothing.
const PORT = 3130;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "public-demo", { INKFAST_PUBLIC_DEMO: "1" });
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) =>
  fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

test("it opens on Larkmoor, says it's a read-only sample at the top, and never makes a real desk", async ({ page }) => {
  await page.goto(`${url}/`, { waitUntil: "networkidle" });
  await expect(page.locator(".question")).toHaveText("Can I trust what AI did this week?");
  await expect(page.locator(".roll-head, .tickets").first()).toBeVisible();
  await expect(page.getByTestId("sample-strip")).toHaveText("Sample desk. Larkmoor Provisions is a made-up company, and nothing here is real. This public copy is for looking around, so nothing on it can be changed. To try signing, run Inkfast on your own computer.");
  await expect(page.getByRole("button", { name: "Back to your desk" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset the sample data" })).toHaveCount(0);
  for (const path of ["/history", "/rescue", "/setup", "/verify/r-1038"]) {
    const reply = await fetch(`${url}${path}`);
    expect(reply.status, path).toBe(200);
  }
  expect(existsSync(join(server.folder, "desk.db"))).toBe(false);
});

test("every change is refused in plain words, so every visitor sees the same Larkmoor", async ({ page }) => {
  for (const [path, body] of [
    ["/api/desk/receipts/r-1039/stamp", { approver: "Grace Lindqvist", next: { finished: true } }],
    ["/api/desk/receipts", { title: "Spam", kind: "internal_briefing" }],
    ["/api/desk/setup", { person: { name: "Someone", can_sign: true } }],
    ["/api/desk/viewing", { viewing: "desk" }],
    ["/api/desk/demo/reset", {}],
    ["/api/desk/share", { on: true }],
    ["/api/desk/backup", {}],
    ["/api/desk/files", { name: "a.txt", base64: "aGk=" }],
  ] as const) {
    const reply = await post(path, body);
    expect(reply.status, path).toBe(403);
    expect(((await reply.json()) as { error: string }).error).toBe("This is the public sample, so nothing on it can be changed. To try signing, run Inkfast on your own computer.");
  }
  // On the screen, a refused stamp says why and nothing lands.
  await page.goto(`${url}/receipts/r-1039`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("stamp-error")).toHaveText("This is the public sample, so nothing on it can be changed. To try signing, run Inkfast on your own computer. Nothing was signed.");
  await expect(page.getByTestId("seal")).toHaveCount(0);
});

test("it answers at the web address it's hosted at, which a normal desk refuses", async () => {
  const { request } = await import("node:http");
  const reply = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: PORT, path: "/verify/r-1038", headers: { host: "receipts-demo.example" } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
  expect(reply.status).toBe(200);
  expect(reply.body).toContain("Verify: Wholesale proposal for Alder Street Grocers");
  expect(reply.body).toContain("is a made-up company.");
  expect(server.outsideCalls()).toBe("");
});
