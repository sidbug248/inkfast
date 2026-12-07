import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// Five labels on every check, and exceptions that expire. A pass needs evidence. A check that failed can be signed
// as an approved exception with a last day; after it, a fail until someone renews it.
const PORT = 3138;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "outcomes");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
  setClock("2026-11-20T15:00:00.000Z");
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

/** The desk's own clock, so a test can step past an exception's last day. Only this test's own desk is touched. */
function setClock(at: string) {
  const db = new DatabaseSync(join(server.folder, "desk.db"));
  db.prepare("INSERT INTO settings (key, value) VALUES ('clock', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(at));
  db.close();
}

const MARGIN = "Rye margin above the floor";

async function bakedWork() {
  const made = await post("/api/desk/receipts", {
    title: "Café price list",
    kind: "internal_briefing",
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Ingredient costs", checked: true, checked_by: "Ada Brennan" }],
    checks: [
      { name: "Totals add up", result: "passed", by: "Ada Brennan" },
      { name: "Supplier invoice matches", result: "passed", by: "Ada Brennan" },
      { name: "Allergen list", result: "not_applicable", by: "Ada Brennan" },
      { name: MARGIN, result: "failed", by: "Ada Brennan" },
    ],
    cost: { total_usd: 2 },
    // A failed check means the work needs a fix, and a fix is work somebody owns.
    next: { action: "Raise the rye price", owner: "Ada Brennan" },
  });
  expect(made.status, await made.clone().text()).toBe(200);
  const id = ((await made.json()) as { receipt: { id: string } }).receipt.id;
  expect((await post(`/api/desk/receipts/${id}/evidence`, { check: "Supplier invoice matches", name: "invoice.pdf", base64: "JVBERi0=", by: "Ada Brennan" })).status).toBe(200);
  return id;
}

const row = (page: Page, name: string) => page.locator('[data-field="checks"] li', { hasText: name });

test("every check shows one of five labels, with a word and a shape, and a pass needs evidence", async ({ page }) => {
  await go(page, "/receipts/new");
  await expect(page.getByLabel("Result").first().locator("option")).toHaveText(["Not run yet", "Passed", "Failed", "Not applicable"]);
  await expect(page.getByTestId("checks-evidence-note")).toHaveText("A check shows as a pass only once evidence is attached to it, on the saved receipt. Until then it shows as unknown.");

  const id = await bakedWork();
  await go(page, `/receipts/${id}`);
  await expect(row(page, "Totals add up").getByTestId("check-outcome")).toHaveText("Unknown:");
  await expect(row(page, "Totals add up").getByTestId("outcome-why")).toHaveText("It's marked passed, but no evidence is attached, so it counts as unknown.");
  await expect(row(page, "Supplier invoice matches").getByTestId("check-outcome")).toHaveText("Pass:");
  await expect(row(page, "Allergen list").getByTestId("check-outcome")).toHaveText("Not applicable:");
  await expect(row(page, MARGIN).getByTestId("check-outcome")).toHaveText("Fail:");
  // Each label has its own shape, so the word never stands alone and neither does a color.
  const shapes = await page.locator('[data-field="checks"] li > svg').evaluateAll((all) => all.map((svg) => svg.innerHTML));
  expect(new Set(shapes).size).toBe(4);
  await go(page, `/verify/${id}`);
  await expect(page.locator(".verify-facts")).toContainText("Checks: 1 pass, 1 fail, 1 not applicable, 1 unknown.");
  await expect(page.locator(".verify-facts")).toContainText("A check shows as a pass only with evidence attached. Without it, it shows as unknown.");

  // The fifth label: the failed check, signed as an approved exception.
  const signed = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true }, exceptions: [{ check: MARGIN, reason: "The new rye price lands next week.", until: "2026-12-31" }] });
  expect(signed.status, await signed.clone().text()).toBe(200);
  await go(page, `/receipts/${id}`);
  await expect(row(page, MARGIN).getByTestId("check-outcome")).toHaveText("Approved exception:");
  const all = await page.locator('[data-field="checks"] li > svg').evaluateAll((svgs) => svgs.map((svg) => svg.innerHTML));
  expect(new Set(all).size).toBe(4);
  expect(server.outsideCalls()).toBe("");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`labels and a lapsed exception pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const id = await bakedWork();
    const signed = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true }, exceptions: [{ check: MARGIN, reason: "The new rye price lands next week.", until: "2026-12-31" }] });
    expect(signed.status, await signed.clone().text()).toBe(200);
    setClock("2027-01-01T15:00:00.000Z");
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    for (const path of ["/", `/receipts/${id}`, `/verify/${id}`]) {
      await go(page, path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => v.id), path).toEqual([]);
    }
    await page.goto(`${url}/receipts/${id}`, { waitUntil: "networkidle" });
    await expect(row(page, MARGIN).getByTestId("check-outcome")).toHaveText("Fail:");
    await context.close();
  });
}
