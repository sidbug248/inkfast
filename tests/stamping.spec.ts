import AxeBuilder from "@axe-core/playwright";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { recheck } from "../src/lib/sealing.mjs";
import { expect, open, test } from "./helpers";

const ACTION = "Share the forecast with the buying team and lock holiday orders";
const stampOf = async (request: import("@playwright/test").APIRequestContext, id: string, data: Record<string, unknown>, headers: Record<string, string> = {}) =>
  request.post(`/api/desk/receipts/${id}/stamp`, { data, headers });
const goodStamp = { approver: "Priya Raman", next: { action: ACTION, owner: "Tomás Herrera", by: "2026-11-10" } };

test("a stamp is real: every browser and a fresh visit sees it, with no storage of its own", async ({ page, browser }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();

  const stranger = await browser.newContext();
  const elsewhere = await stranger.newPage();
  await elsewhere.goto("/verify/r-1039", { waitUntil: "networkidle" });
  await expect(elsewhere.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  await expect(elsewhere.getByText("Signed by")).toContainText("Priya Raman");
  await expect(elsewhere.locator('[data-field="next"]')).toContainText("Tomás Herrera owns this");
  expect(await elsewhere.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("demo") && (localStorage.getItem(key) ?? "").includes("approvals")))).toEqual([]);
  await stranger.close();

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByTestId("seal")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toHaveCount(0);
});

test("old approvals left in a browser sign nothing", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "receipts-demo-v1",
      JSON.stringify({ approvals: { "r-1039": { name: "Mallory", role: "x", mark: "M", at: "2026-11-06T15:42:00-05:00", digest: "a".repeat(64), next: { action: "x", owner: "x", by: "2026-11-10" } } }, policy: "light", sound: true, plain: false }),
    ),
  );
  await open(page, "/receipts/r-1039");
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toBeVisible();
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await open(page, "/verify/r-1039");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet. Nobody has signed it.");
  await open(page, "/policy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your policy is Standard.");
  // A preference from the same place still counts: that's what browser storage is for.
  await open(page, "/receipts/r-1039");
  await expect(page.getByRole("switch", { name: /Stamp sound/ })).toBeChecked();
});

test("the server's reply comes fast enough that the seal is never waiting on it", async ({ request }) => {
  const started = Date.now();
  const response = await stampOf(request, "r-1040", { approver: "Priya Raman", next: { action: "Send it", owner: "Mei Tanaka", by: "2026-11-11" } });
  const took = Date.now() - started;
  expect(response.ok()).toBe(true);
  // The seal's impact is at 300ms. On this machine the whole round trip is a small fraction of that.
  expect(took).toBeLessThan(200);
  test.info().annotations.push({ type: "stamp round trip", description: `${took}ms` });
});

test("a slow server still means no false stamp: nothing shows signed until it's signed", async ({ page }) => {
  // The server's answer is held until the checks below are done, so a busy machine can't let it through early.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = false;
  await page.route("**/api/desk/receipts/*/stamp", async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect.poll(() => asked).toBe(true);
  await page.waitForTimeout(150);
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await expect(page.getByTestId("announcer")).toBeEmpty();
  release();
  await expect(page.getByTestId("seal")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Stamped by Priya Raman" })).toBeFocused();
});

test("if saving fails, no seal lands, focus goes to the reason, and pressing again works", async ({ page }) => {
  let fail = true;
  await page.route("**/api/desk/receipts/*/stamp", async (route) => {
    if (fail) await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "That didn't save. Nothing changed. Try again." }) });
    else await route.continue();
  });
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  const error = page.getByTestId("stamp-error");
  await expect(error).toContainText("Nothing was signed.");
  await expect(error).toBeFocused();
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await expect(page.getByTestId("announcer")).toBeEmpty();

  fail = false;
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
});

test("if the server is gone, it says so plainly", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.route("**/api/desk/receipts/*/stamp", (route) => route.abort());
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("stamp-error")).toContainText("Check that Inkfast is still running");
  await expect(page.getByTestId("seal")).toHaveCount(0);
});

test("a refusal the screen didn't foresee lands on the right field", async ({ page }) => {
  await page.route("**/api/desk/receipts/*/stamp", (route) =>
    route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "This can't be stamped yet.", fields: { next_by: "Pick a date, so the owner knows when it's due." } }) }),
  );
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByLabel("By when")).toBeFocused();
  await expect(page.locator("#next-by-error")).toBeVisible();
});

test("signing the same receipt from a stale tab is refused, and the first signature stands", async ({ page, request }) => {
  await open(page, "/receipts/r-1039");
  expect((await stampOf(request, "r-1039", goodStamp)).ok()).toBe(true);
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("stamp-error")).toContainText("This receipt is stamped");
});

test("a double press signs once", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/stamp")) posts.push(req.url());
  });
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).dblclick();
  await expect(page.getByTestId("seal")).toBeVisible();
  await page.waitForTimeout(200);
  expect(posts).toHaveLength(1);
  await expect(page.getByTestId("stamp-error")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`stamp errors, ${colorScheme}`, () => {
    test.use({ colorScheme });
    test("the error passes axe", async ({ page }) => {
      await page.route("**/api/desk/receipts/*/stamp", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "That didn't save. Nothing changed. Try again." }) }));
      await open(page, "/receipts/r-1039");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByTestId("stamp-error")).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    });
  });
}

test.describe("the door", () => {
  test("a stamp with no approver, no choice, no owner or a date that is not one is refused by a direct request", async ({ request }) => {
    for (const [data, field] of [
      [{ next: goodStamp.next }, "approver"],
      [{ approver: "Priya Raman" }, "next_choice"],
      [{ approver: "Priya Raman", next: { ...goodStamp.next, action: "" } }, "next_action"],
      [{ approver: "Priya Raman", next: { ...goodStamp.next, owner: "" } }, "next_owner"],
      [{ approver: "Priya Raman", next: { ...goodStamp.next, by: "soon" } }, "next_by"],
      [{ approver: "Mallory Nobody", next: goodStamp.next }, "approver"],
      [{ approver: "Dele Adeyemi", next: goodStamp.next }, "approver"],
    ] as const) {
      const response = await stampOf(request, "r-1039", data);
      expect(response.status(), JSON.stringify(data)).toBe(422);
      expect((await response.json()).fields[field]).toBeTruthy();
    }
    const after = await stampOf(request, "r-1039", goodStamp);
    expect(after.ok()).toBe(true);
  });

  test("a stamp can't bring a tier, status or fingerprint of its own", async ({ request }) => {
    for (const extra of [{ risk_tier: { level: "low" } }, { status: "stamped" }, { stamp: { digest: "x" } }, { approved_by: { name: "x" } }, { digest: "a".repeat(64) }]) {
      const response = await stampOf(request, "r-1039", { ...goodStamp, ...extra });
      expect(response.status(), JSON.stringify(extra)).toBe(422);
    }
  });

  test("the server won't sign what has a failed check, whatever a request says", async ({ request }) => {
    const response = await stampOf(request, "r-1041", goodStamp);
    expect(response.status()).toBe(422);
    expect((await response.json()).fields.blockers).toContain("$88.00");
  });

  test("a receipt that doesn't exist gets a plain answer", async ({ request }) => {
    const response = await stampOf(request, "r-nope", goodStamp);
    expect(response.status()).toBe(404);
  });

  test("another website can't reach the desk through a visitor's browser", async ({ request }) => {
    const attempts: Record<string, string>[] = [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { host: "evil.example" }];
    for (const headers of attempts) {
      const response = await stampOf(request, "r-1039", goodStamp, headers);
      expect(response.status(), JSON.stringify(headers)).toBe(403);
    }
    const reset = await request.post("/api/desk/demo/reset", { data: {}, headers: { origin: "https://evil.example" } });
    expect(reset.status()).toBe(403);
    const policy = await request.post("/api/desk/policy", { data: { policy: "light" }, headers: { origin: "https://evil.example" } });
    expect(policy.status()).toBe(403);
  });

  test("a plain web form can't post to the desk", async ({ request }) => {
    const response = await request.post("/api/desk/receipts/r-1039/stamp", { form: { approver: "Priya Raman" } });
    expect(response.status()).toBe(403);
  });

  test("garbage gets a plain answer, not a crash", async ({ request }) => {
    for (const data of [Buffer.from("{not json"), Buffer.from('"just a string"'), Buffer.from("[1,2]"), Buffer.from("null")]) {
      const response = await request.post("/api/desk/receipts/r-1039/stamp", { data, headers: { "content-type": "application/json" } });
      expect(response.status(), data.toString()).toBe(400);
    }
  });

  test("a policy that isn't one of the three is refused, and the policy stays", async ({ request, page }) => {
    const response = await request.post("/api/desk/policy", { data: { policy: "anything-goes" } });
    expect(response.status()).toBe(422);
    await open(page, "/policy");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your policy is Standard.");
  });
});

test.describe("surviving a restart", () => {
  const PORT = 3102;
  // Cleanup only ever deletes this one folder, named here.
  const folder = join("test-results", "restart-desk");
  let server: ChildProcess | null = null;

  async function start() {
    server = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "start", "--port", String(PORT)], {
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", INKFAST_DATA_DIR: folder },
      stdio: "ignore",
    });
    for (let i = 0; i < 100; i += 1) {
      try {
        if ((await fetch(`http://localhost:${PORT}/policy`)).ok) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("The second server never came up.");
  }

  function killHard() {
    if (server?.pid) execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: "ignore" });
    server = null;
  }

  test.beforeEach(() => rmSync(folder, { recursive: true, force: true }));
  test.afterEach(() => {
    try {
      killHard();
    } catch {
      // Already gone.
    }
    rmSync(folder, { recursive: true, force: true });
  });

  test("a stamp survives the server being killed outright, and still rechecks clean", async ({ request }) => {
    await start();
    await request.post(`http://localhost:${PORT}/api/desk/viewing`, { data: { viewing: "demo" } });
    const response = await request.post(`http://localhost:${PORT}/api/desk/receipts/r-1039/stamp`, { data: goodStamp });
    expect(response.ok()).toBe(true);
    const digest = (await response.json()).receipt.stamp.digest;

    killHard();
    await new Promise((resolve) => setTimeout(resolve, 500));
    await start();

    const page = await (await fetch(`http://localhost:${PORT}/verify/r-1039`)).text();
    expect(page).toContain("A named person signed it");
    expect(page).toContain(digest.slice(0, 8));

    const db = new DatabaseSync(join(folder, "demo.db"), { readOnly: true });
    const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = 'r-1039'").get() as { doc: string }).doc);
    const salts = Object.fromEntries((db.prepare("SELECT path, salt FROM stamp_salts WHERE receipt_id = 'r-1039'").all() as { path: string; salt: string }[]).map((row) => [row.path, row.salt]));
    db.close();
    expect(recheck(doc, salts)).toEqual({ ok: true, changed: [] });
  });
});
