import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { ownServer, type OwnServer } from "./support/own-server";

// Everything here runs on a real, empty desk: its own server and its own folder, with no Larkmoor in sight.
const PORT = 3111;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "flow");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) =>
  fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function setUpDesk() {
  await post("/api/desk/setup", { company: { name: "Acme Foods", time_zone: "Asia/Tokyo" } });
  await post("/api/desk/setup", { person: { name: "Ana Ruiz", role: "Finance Analyst", can_sign: false } });
  await post("/api/desk/setup", { person: { name: "Sam Cole", role: "Finance Director", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Łukasz Nowak", role: "CFO", can_sign: true } });
}

const draft = (over: Record<string, unknown> = {}) => ({
  title: "Q4 fuel forecast",
  kind: "financial_forecast",
  team: "Finance",
  made_by: { name: "Ana Ruiz" },
  made_with: [{ tool: "Claude" }],
  sources: [
    { title: "Fuel ledger", checked: true, checked_by: "Ana Ruiz", private: false },
    { title: "SECRET board notes", checked: true, checked_by: "Sam Cole", private: true },
  ],
  checks: [{ name: "Totals tie out", result: "passed", by: "Sam Cole" }],
  cost: { total_usd: 23.4, hours: 4, private: true },
  outcome: null,
  ...over,
});

async function makeReceipt(over: Record<string, unknown> = {}) {
  const reply = await post("/api/desk/receipts", draft(over));
  expect(reply.status).toBe(200);
  return ((await reply.json()) as { receipt: { id: string } }).receipt.id;
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const scan = async (page: Page, what: string) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${what}: ${v.id}`)).toEqual([]);
};

const noEmDash = async (page: Page) => expect(await page.locator("body").innerText()).not.toContain("\u2014");

test("a fresh install opens on an empty desk with two doors, not on the sample", async ({ page }) => {
  await go(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing to check yet.");
  await expect(page.getByRole("link", { name: "Make your first receipt" })).toBeVisible();
  await expect(page.getByText("Larkmoor Provisions")).toHaveCount(0);
  await scan(page, "first run");

  await expect(page.getByTestId("sample-strip")).toHaveCount(0);
  await page.getByRole("button", { name: "Look around with Larkmoor" }).first().click();
  await expect(page.getByText("Sample data. Larkmoor Provisions is a made-up company.")).toBeVisible();
  // The sample says so at the top of every screen, so nobody mistakes it for their own desk.
  for (const path of ["/", "/rescue", "/costs", "/policy", "/history", "/setup", "/receipts/r-1038", "/receipts/new"]) {
    await go(page, path);
    await expect(page.getByTestId("sample-strip"), path).toContainText("Sample desk. Larkmoor Provisions is a made-up company, and nothing here is real.");
  }
  await page.getByRole("button", { name: "Back to your desk" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing to check yet.");
});

test("the first receipt asks who's on the desk first, then the whole way from nothing to a checked stamp works by keyboard", async ({ page }) => {
  await go(page, "/");
  await page.getByRole("link", { name: "Make your first receipt" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/setup\?first=1/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet. Nobody can sign yet.");

  await page.getByLabel("Company name").fill("Acme Foods");
  await page.getByLabel("Company name").press("Enter");
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.locator("#setup-person").fill("Sam Cole");
  await page.getByLabel("Role").fill("Finance Director");
  await page.getByLabel("Role").press("Enter");
  await expect(page.getByRole("row", { name: /Sam Cole/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet. It hasn't been backed up.");
  await page.locator("#setup-person").fill("Ana Ruiz");
  await page.getByRole("switch", { name: /Named approver/ }).uncheck({ force: true });
  await page.getByLabel("Role").fill("Finance Analyst");
  await page.getByLabel("Role").press("Enter");
  await expect(page.getByRole("row", { name: /Ana Ruiz/ })).toBeVisible();

  await page.getByRole("link", { name: "Make your first receipt" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/receipts\/new/);

  await page.locator("#d-title").fill("Q4 fuel forecast");
  await page.getByLabel("Kind of work").selectOption("financial_forecast");
  await expect(page.getByTestId("tier-note")).toContainText("Financial forecasts are high risk. Set by the Standard policy.");
  await page.getByLabel("Made by").selectOption("Ana Ruiz");
  await page.getByLabel("AI tool").fill("Claude");
  await page.getByLabel("Source, or drop a file").fill("Fuel ledger");
  await page.getByRole("switch", { name: /^Checked/ }).check({ force: true });
  await page.getByLabel("What was checked").fill("Totals tie out");
  await page.getByLabel("Result").selectOption("passed");
  await page.getByLabel("Total, in dollars").fill("23.40");
  await expect(page.getByTestId("form-status")).toContainText("This will wait for a stamp");
  await expect(page.locator("aside.rail")).toContainText("Sam Cole can sign this.");
  await page.getByLabel("Total, in dollars").press("Enter");

  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]{16}\?saved=1/);
  await expect(page.getByTestId("saved-note")).toHaveText("Saved. It hangs on the rail, waiting for a stamp.");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");

  await page.getByRole("radio", { name: "Something happens next" }).check();
  await page.locator("#next-action").fill("Share it with the buying team");
  await page.locator("#next-owner").selectOption("Ana Ruiz");
  await page.locator("#next-by").fill("2030-01-15");
  await expect(page.getByLabel("Who is signing").locator("option")).toHaveText(["Sam Cole"]);
  await expect(page.getByText("There are no logins yet, so it can't prove who pressed the button.")).toBeVisible();
  await page.getByRole("button", { name: "Approve and stamp" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: /Stamped by Sam Cole/ })).toBeVisible();

  await page.getByRole("link", { name: "Open the verify page" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/verify\/r-[a-z2-7]{16}\?fp=[0-9a-f]{64}/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  await expect(page.locator(".verify-facts")).toContainText("Nothing has changed since it was signed");
  await expect(page.getByTestId("seal")).toBeVisible();
  await expect(page.getByText("Sample data")).toHaveCount(0);

  const id = /\/verify\/(r-[a-z2-7]{16})/.exec(page.url())![1];
  const proof = (await (await fetch(`${url}/verify/${id}/proof.json`)).json()) as { fingerprint: string };
  expect(checkProof(proof)).toEqual([]);

  // A real clock, in Home's answer too.
  await go(page, "/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. Nothing risky went out unsigned.");
});

test("the form shows what policy will do, and a failed check asks who owns the fix", async ({ page }) => {
  await setUpDesk();
  await go(page, "/receipts/new");
  await scan(page, "new receipt");
  await noEmDash(page);
  await page.locator("#d-title").fill("Holiday captions");
  await page.getByLabel("Kind of work").selectOption("social_copy");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("Low");
  await page.getByLabel("Made by").selectOption("Ana Ruiz");
  await expect(page.locator("aside.rail")).toContainText("That's Ana Ruiz.");
  await page.getByLabel("Kind of work").selectOption("financial_forecast");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");

  await page.getByLabel("AI tool").fill("Claude");
  await page.getByLabel("What was checked").fill("Totals tie out");
  await page.getByLabel("Result").selectOption("failed");
  await expect(page.getByTestId("form-status")).toContainText("This can't be stamped yet");
  await expect(page.getByTestId("next-fix")).toBeVisible();
  await page.getByLabel("Total, in dollars").fill("5");

  await page.locator("#d-fix-action").fill("Find the $40 the totals are out by");
  await page.getByLabel("By when").fill("2030-01-20");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(page.getByTestId("saved-note")).toHaveText("Saved. It hangs on the rail until the fix is in.");
  await expect(page.locator("aside.rail")).toContainText("Find the $40 the totals are out by");
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toHaveCount(0);
});

test("a missing cost stays missing, and the form's other gaps say so", async ({ page }) => {
  await setUpDesk();
  await go(page, "/receipts/new");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page.locator("#d-title")).toBeFocused();
  await expect(page.locator("#d-title-error")).toHaveText("Say what was made, in one line.");
  await expect(page.locator("#d-kind-error")).toHaveText("Pick the kind of work, or choose Not sure yet. Your policy uses it to set the risk tier.");
  await expect(page.getByTestId("form-error")).toContainText("2 things need another look. Nothing was saved.");
  await scan(page, "new receipt with errors");

  await page.locator("#d-title").fill("Vendor notes");
  await page.getByLabel("Kind of work").selectOption("internal_briefing");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(page.locator('[data-field="made_with"]')).toContainText("Nobody recorded which tool made this.");
  await expect(page.locator('[data-field="cost"]')).toContainText("Nobody recorded what this cost.");
  await expect(page.locator('[data-field="sources"]')).toContainText("Nobody recorded the sources.");
});

test("nothing typed or sent can set a tier, and the new door says why", async () => {
  await setUpDesk();
  for (const key of ["risk_tier", "status", "approved_by", "stamp"]) {
    const reply = await post("/api/desk/receipts", draft({ [key]: { level: "low" } }));
    expect(reply.status, key).toBe(422);
  }
  const budget = await post("/api/desk/receipts", draft({ cost: { total_usd: 1, budget_usd: 99999, private: false } }));
  expect(budget.status).toBe(422);
  const other = await fetch(`${url}/api/desk/receipts`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify(draft()) });
  expect(other.status).toBe(403);
});

test("work pasted or attached stays on the desk: its hash is signed, and its contents never reach a verify page", async ({ page }) => {
  await setUpDesk();
  await go(page, "/receipts/new");
  await page.locator("#d-title").fill("Pricing memo");
  await page.getByLabel("Kind of work").selectOption("internal_briefing");
  await page.getByLabel("Made by").selectOption("Ana Ruiz");
  await page.getByLabel("AI tool").fill("Claude");
  await page.getByLabel("The work itself. Paste it here, or drop a file here.").fill("SECRET-PASTED-WORK the real contents");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(page.locator('[data-field="work"]')).toContainText("The work itself: pasted text.");
  const id = /\/receipts\/(r-[a-z2-7]+)/.exec(page.url())![1];
  await expect(page.getByRole("link", { name: "Download it" })).toBeVisible();

  const href = await page.getByRole("link", { name: "Download it" }).getAttribute("href");
  const download = await fetch(`${url}${href}`);
  expect(await download.text()).toContain("SECRET-PASTED-WORK");
  expect(download.headers.get("content-disposition")).toContain("attachment");
  expect((await fetch(`${url}${href}`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);

  const stamped = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ana Ruiz", next: { action: "Send it", owner: "Ana Ruiz", by: "2030-02-01" } });
  expect(stamped.status).toBe(200);
  const bodies = [await (await fetch(`${url}/verify/${id}`)).text(), await (await fetch(`${url}/verify/${id}/proof.json`)).text()];
  for (const body of bodies) expect(body).not.toContain("SECRET-PASTED-WORK");
  const proof = JSON.parse(bodies[1]) as { hidden: string[]; field_hashes: Record<string, string> };
  expect(proof.hidden).toContain("work.output");
  expect(proof.field_hashes["work.output"]).toMatch(/^[0-9a-f]{64}$/);

  await go(page, `/verify/${id}`);
  await expect(page.locator('[data-field="work"]')).toContainText("The work itself is hidden by Acme Foods.");
});

test("choosing a file works from the keyboard way, and a claimed file that isn't here is refused", async ({ page }) => {
  await setUpDesk();
  await go(page, "/receipts/new");
  await page.getByTestId("work-file").setInputFiles({ name: "forecast.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
  await expect(page.getByTestId("work-drop")).toContainText("forecast.csv is ready");
  await page.locator("#d-title").fill("Forecast");
  await page.getByLabel("Kind of work").selectOption("internal_briefing");
  await page.getByLabel("Made by").selectOption("Ana Ruiz");
  await page.getByLabel("AI tool").fill("Claude");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(page.locator('[data-field="work"]')).toContainText("The work itself: forecast.csv.");

  const fake = await post("/api/desk/receipts", draft({ output: { kind: "file", sha256: "0".repeat(64), size: 1, private: false } }));
  expect(fake.status).toBe(422);
});

test("open work can change, a kind can't lower its tier, and two tabs can't overwrite each other", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  await go(page, `/receipts/${id}`);
  await page.getByRole("link", { name: "Change this receipt" }).click();
  await expect(page).toHaveURL(new RegExp(`/receipts/${id}/edit`));
  await expect(page.locator("#d-title")).toHaveValue("Q4 fuel forecast");
  await page.locator("#d-title").fill("Q4 fuel forecast, revised");
  await page.getByLabel("Kind of work").selectOption("social_copy");
  await page.getByRole("button", { name: "Save these changes" }).click();
  await expect(page.getByText("A change of kind can't lower a receipt's risk tier", { exact: false }).first()).toBeVisible();
  await expect(page.getByLabel("Kind of work")).toBeFocused();
  await page.getByLabel("Kind of work").selectOption("financial_forecast");
  await page.getByRole("button", { name: "Save these changes" }).click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Q4 fuel forecast, revised");

  const stale = await post(`/api/desk/receipts/${id}`, { version: 0, draft: draft() });
  expect(stale.status).toBe(409);
});

test("withdrawing needs a reason, says what happens next, and the verify page tells the truth", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  await go(page, `/receipts/${id}`);
  await page.getByRole("button", { name: "Withdraw it" }).click();
  await expect(page.getByLabel("Why is this being withdrawn?")).toBeFocused();
  await expect(page.getByText("The reason is kept on the receipt.")).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  await page.getByRole("button", { name: "Withdraw it" }).click();
  await page.getByRole("button", { name: "Withdraw this receipt" }).click();
  await expect(page.getByText("Say why this is being withdrawn.")).toBeVisible();
  await page.getByLabel("Why is this being withdrawn?").fill("Filed under the wrong kind of work.");
  await page.getByLabel("Who is withdrawing it").selectOption("Ana Ruiz");
  await page.getByRole("button", { name: "Withdraw this receipt" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Withdrawn" })).toBeVisible();
  // What comes after withdrawn work is its replacement, linked to it.
  await expect(page.getByRole("link", { name: "Make its replacement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toHaveCount(0);
  await scan(page, "withdrawn receipt");

  await go(page, `/verify/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. This work was withdrawn.");
  await expect(page.locator(".verify-facts")).toContainText("Ana Ruiz withdrew it on");
});

test("an outcome added later reads as added later, and the recheck still passes", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Cole", next: { action: "Send it", owner: "Ana Ruiz", by: "2030-02-01" } });
  await go(page, `/receipts/${id}`);
  await page.getByRole("button", { name: "Say how it turned out" }).click();
  await page.getByLabel("In a sentence").fill("Surcharge of 4.2 percent on rural routes.");
  await page.getByLabel("Who is adding this").selectOption("Ana Ruiz");
  await page.getByRole("button", { name: "Add the outcome" }).click();
  await expect(page.locator('[data-field="outcome"]')).toContainText("Surcharge of 4.2 percent on rural routes.");
  await expect(page.locator('[data-field="outcome"]')).toContainText("Added later by Ana Ruiz,");
  await expect(page.getByRole("button", { name: "Say how it turned out" })).toHaveCount(0);

  await go(page, `/verify/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  await expect(page.locator('[data-field="outcome"]')).toContainText("Added later by Ana Ruiz,");
});

test("dates follow the desk's time zone", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  await go(page, `/receipts/${id}`);
  const expected = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Tokyo" }).format(new Date());
  await expect(page.locator(".receipt-head")).toContainText(`Opened ${expected}.`);
  await expect(page.locator("html")).not.toHaveAttribute("data-hydration-error", /.+/);
});

test("back up, change something, restore: the stamp is back, its recheck says so, and it can be undone", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Cole", next: { action: "Send it", owner: "Ana Ruiz", by: "2030-02-01" } });

  await go(page, "/setup");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet. It hasn't been backed up.");
  await expect(page.getByText("2 named approvers.")).toBeVisible();
  await scan(page, "setup, no backups");
  await noEmDash(page);

  await page.getByRole("button", { name: "Back up desk" }).click();
  await expect(page.getByTestId("setup-status")).toContainText("Backed up. desk-");
  await expect(page.getByTestId("setup-status")).toContainText("is in desk-data/backups.");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Yes. Backed up today at");
  await expect(page.locator(".backup-row")).toHaveCount(1);
  const files = (await page.locator(".backup-row").first().getAttribute("data-backup"))!;
  expect(existsSync(join(server.folder, "backups", files))).toBe(true);

  const later = await makeReceipt({ title: "Made after the backup" });
  await go(page, `/receipts/${later}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Made after the backup");

  await go(page, "/setup");
  await page.getByRole("button", { name: /Restore the backup from today/ }).click();
  await expect(page.getByText(/Put your desk back as it was today at/)).toBeFocused();
  await scan(page, "setup, restore question");
  await page.getByRole("button", { name: "Keep things as they are" }).click();
  await expect(page.getByText(/Put your desk back/)).toHaveCount(0);
  await page.getByRole("button", { name: /Restore the backup from today/ }).click();
  await page.getByRole("button", { name: "Restore this backup" }).click();

  await expect(page.getByTestId("setup-status")).toContainText("Your desk is back. Every stamp rechecked, and it still matches.");
  await expect(page.getByTestId("setup-status")).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Yes. Restored to today at");
  await expect(page.locator(".backup-row")).toHaveCount(2);
  await expect(page.locator(".backup-row").first()).toContainText("just before a restore");

  expect((await fetch(`${url}/verify/${later}/proof.json`)).status).toBe(404);
  const proof = (await (await fetch(`${url}/verify/${id}/proof.json`)).json()) as { rechecked: { ok: boolean } };
  expect(proof.rechecked.ok).toBe(true);

  // The way back: the copy taken just before the restore has the later receipt.
  await page.getByRole("button", { name: /Restore the backup from today/ }).first().click();
  await page.getByRole("button", { name: "Restore this backup" }).click();
  // The status line already says this from the first restore, so wait for the second one's safety copy.
  await expect(page.locator(".backup-row")).toHaveCount(3);
  await expect(page.getByTestId("setup-status")).toContainText("Your desk is back.");
  expect((await fetch(`${url}/verify/${later}/proof.json`)).status).toBe(200);
});

test("a restore refuses a path or a name that isn't a backup", async () => {
  await setUpDesk();
  for (const name of ["../desk.db", "C:\\Windows\\system.ini", "desk.db", "desk-2026-01-01T000000Z.db"]) {
    const reply = await post("/api/desk/backup/restore", { name });
    expect(reply.status, name).toBe(422);
  }
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every new screen passes axe and fits a 320px screen, ${colorScheme}`, async ({ browser }) => {
    await setUpDesk();
    const id = await makeReceipt();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 }, baseURL: url });
    const page = await context.newPage();
    for (const path of ["/", "/setup", "/receipts/new", `/receipts/${id}`, `/receipts/${id}/edit`, "/rescue"]) {
      await go(page, path);
      await scan(page, `${path}, ${colorScheme}`);
      await noEmDash(page);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${path} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    }
    await context.close();
  });
}

test("your own desk opens pilot rescue on a door, rather than showing someone else's pilot", async ({ page }) => {
  await setUpDesk();
  await go(page, "/rescue");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("None brought in yet.");
  await expect(page.getByRole("link", { name: "Bring in a stalled pilot" })).toHaveAttribute("href", "/rescue/new");
  await expect(page.getByText("Larkmoor Provisions")).toHaveCount(0);
});

test("letters and emoji the preview's font can't draw are never sent to another server", async ({ request }) => {
  await setUpDesk();
  const id = await makeReceipt({ title: "Прогноз 売上 🚀 Q4", team: "Финансы" });
  await post(`/api/desk/receipts/${id}/stamp`, { approver: "Łukasz Nowak", next: { action: "Send it", owner: "Ana Ruiz", by: "2030-02-01" } });
  const image = await request.get(`${url}/verify/${id}/opengraph-image`);
  expect(image.status()).toBe(200);
  expect((await image.body()).length).toBeGreaterThan(5000);
  expect((await request.get(`${url}/verify/${id}`)).status()).toBe(200);
  expect(server.outsideCalls()).toBe("");
});

test("the demo's Setup says what it is, and reset still leaves your desk's file alone", async ({ page }) => {
  await setUpDesk();
  const id = await makeReceipt();
  const before = readFileSync(join(server.folder, "desk.db"));
  await post("/api/desk/viewing", { viewing: "demo" });
  await go(page, "/setup");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This is the sample desk.");
  await expect(page.getByRole("button", { name: "Back up desk" })).toHaveCount(0);
  await scan(page, "setup on the sample");
  expect((await post("/api/desk/demo/reset", {})).status).toBe(200);
  expect(readFileSync(join(server.folder, "desk.db")).equals(before)).toBe(true);
  await post("/api/desk/viewing", { viewing: "desk" });
  expect((await fetch(`${url}/verify/${id}/proof.json`)).status).toBe(200);
});
