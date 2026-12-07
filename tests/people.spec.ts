import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// Fixing a name and marking someone as no longer here, on Setup, on a real empty desk of its own.
const PORT = 3126;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "people");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Acme Foods", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ana Ruiz", role: "Finance Analyst", can_sign: false } });
  await post("/api/desk/setup", { person: { name: "Sam Cole", role: "Finance Director", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Lee Prak", role: "Marketing", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const people = (page: Page) => page.getByRole("table").first();

test("a typo in a name is fixed from Setup, by keyboard, while nothing names it yet", async ({ page }) => {
  await go(page, "/setup");
  await page.getByRole("button", { name: "Fix name or role of Lee Prak" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#edit-person")).toBeFocused();
  await expect(page.locator("#edit-person")).toHaveValue("Lee Prak");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Lee Park");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Lee Prak is now Lee Park." })).toBeVisible();
  await expect(people(page)).toContainText("Lee Park");
  await expect(people(page)).not.toContainText("Lee Prak");
});

test("a name on open, unsigned work can be fixed, and the work takes the fixed name", async ({ page }) => {
  const made = await post("/api/desk/receipts", { title: "Q4 forecast", kind: "internal_briefing", made_by: { name: "Lee Prak" }, made_with: [{ tool: "Claude" }], sources: [], checks: [{ name: "Totals tie out", result: "passed", by: "Lee Prak" }], cost: { total_usd: 5 } });
  expect(made.status).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  await go(page, "/setup");
  await page.getByRole("button", { name: "Fix name or role of Lee Prak" }).click();
  await page.locator("#edit-person").fill("Lee Park");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Lee Prak is now Lee Park. The one unsigned receipt that names them has the new name too." })).toBeVisible();
  await go(page, `/receipts/${receipt.id}`);
  await expect(page.locator(".receipt-layout")).toContainText("Lee Park");
  await expect(page.locator(".receipt-layout")).not.toContainText("Lee Prak");
  // The receipt's own history still says who made it under the old name, and that the name was fixed.
  await expect(page.getByTestId("receipt-history")).toContainText("It names Lee Park now, instead of Lee Prak, because the name was fixed before anyone signed it.");
  // Once that work is signed, the name is on record and stays as it is. Low-risk work is signed by its maker.
  expect((await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Lee Park", next: { finished: true } })).status).toBe(200);
  const again = await post("/api/desk/setup", { change: { name: "Lee Park", new_name: "Lee Parker" } });
  expect(again.status).toBe(409);
  expect(((await again.json()) as { error: string }).error).toBe("Lee Park is named on 1 receipt that was signed or withdrawn, and what's on record doesn't change. To use a new name from now on, add it as a new person, then mark Lee Park as no longer here. Both names stay on record.");
});

test("a name on signed work can't be changed, and the screen says what to do instead", async ({ page }) => {
  const made = await post("/api/desk/receipts", { title: "Q4 forecast", kind: "internal_briefing", made_by: { name: "Ana Ruiz" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 } });
  expect(made.status).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  expect((await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Ana Ruiz", next: { finished: true } })).status).toBe(200);
  await go(page, "/setup");
  await page.getByRole("button", { name: "Fix name or role of Ana Ruiz" }).click();
  await page.locator("#edit-person").fill("Ana Ruiz-Lopez");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#edit-person-error")).toHaveText("Nothing was saved. Ana Ruiz is named on 1 receipt that was signed or withdrawn, and what's on record doesn't change. To use a new name from now on, add it as a new person, then mark Ana Ruiz as no longer here. Both names stay on record.");
  await expect(page.locator("#edit-person")).toBeFocused();
  // The role can still change.
  await page.locator("#edit-person").fill("Ana Ruiz");
  await page.locator("#edit-role").fill("Senior Analyst");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(people(page)).toContainText("Senior Analyst");
});

test("someone marked as no longer here leaves the pickers, stays listed, and can come back", async ({ page }) => {
  const made = await post("/api/desk/receipts", { title: "Q4 forecast", kind: "internal_briefing", made_by: { name: "Sam Cole" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  expect((await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Sam Cole", next: { finished: true } })).status).toBe(200);

  await go(page, "/setup");
  await page.getByRole("button", { name: "No longer here: Sam Cole" }).click();
  const ask = page.getByTestId("person-leave");
  await expect(ask).toContainText("Nothing is deleted");
  await expect(ask.getByRole("button", { name: "Mark as no longer here" })).toBeFocused();
  await ask.getByRole("button", { name: "Mark as no longer here" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sam Cole is marked as no longer here. Nothing they made or signed has changed." })).toBeVisible();
  await expect(people(page)).not.toContainText("Sam Cole");
  await expect(page.getByTestId("people-gone")).toContainText(/Sam Cole, Finance Director\. Since \w{3} \d+, \d{4}\. Still named on everything they made or signed\./);

  // Not offered for new work or for leading a rescue.
  await go(page, "/receipts/new");
  await expect(page.getByLabel("Made by").locator("option")).toHaveText(["Not recorded", "Ana Ruiz", "Lee Prak"]);
  await go(page, "/rescue/new");
  await expect(page.getByLabel("Who is leading the rescue?").locator("option")).toHaveText(["Ana Ruiz", "Lee Prak"]);
  // What they signed still says so, and its verify page still says yes.
  await go(page, `/receipts/${receipt.id}`);
  await expect(page.locator('[data-field="approved_by"]')).toContainText("Sam Cole");
  await go(page, `/verify/${receipt.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Signed, but nobody recorded its sources or checks.");

  await go(page, "/setup");
  await page.getByRole("button", { name: "Bring back Sam Cole" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sam Cole is back on this desk." })).toBeVisible();
  await expect(people(page)).toContainText("Sam Cole");
  await expect(page.getByTestId("people-gone")).toHaveCount(0);
});

test("the last named approver can't be marked as gone, and the screen says why", async ({ page }) => {
  await post("/api/desk/setup", { here: { name: "Lee Prak", here: false } });
  await go(page, "/setup");
  await page.getByRole("button", { name: "No longer here: Sam Cole" }).click();
  await page.getByTestId("person-leave").getByRole("button", { name: "Mark as no longer here" }).click();
  await expect(page.getByTestId("person-leave").getByRole("alert")).toHaveText("Sam Cole is the only named approver. Make someone else a named approver first, or work that needs one could never be signed.");
  await page.getByRole("button", { name: "Keep them" }).click();
  await expect(people(page)).toContainText("Sam Cole");
});

test("a rescue week owned by someone who left still shows them, and says so", async ({ page }) => {
  const { csvBody } = await import("./support/pilot");
  const kept = await post("/api/desk/rescues", { pilot: { name: "Clause Finder", lead: "Lee Prak" }, files: [], csvs: [csvBody("log.csv", "Date,What was made\n2026-09-01,One\n")], answers: {} });
  const { rescue } = (await kept.json()) as { rescue: { id: string } };
  await post(`/api/desk/rescues/${rescue.id}/start`, { by: "Lee Prak" });
  await post("/api/desk/setup", { here: { name: "Lee Prak", here: false } });
  await go(page, `/rescue/${rescue.id}`);
  await expect(page.getByLabel("Week 2 owner")).toHaveValue("Lee Prak");
  await expect(page.getByLabel("Week 2 owner").locator("option").first()).toHaveText("Lee Prak (no longer here)");
  await page.getByLabel("Week 2 owner").selectOption("Ana Ruiz");
  await expect(page.getByTestId("rescue-result")).toHaveText("Week 2 now belongs to Ana Ruiz.");
  await go(page, "/setup");
  await expect(page.getByTestId("people-gone")).toContainText("Still the owner of 3 rescue weeks. Give those to someone who is here.");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the people forms pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    await post("/api/desk/setup", { here: { name: "Lee Prak", here: false } });
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    const check = async (what: string) => {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => `${what}: ${v.id}`)).toEqual([]);
      expect(await page.locator("body").innerText()).not.toContain("—");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${what} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    };
    await go(page, "/setup");
    await check("people, with someone gone");
    await page.getByRole("button", { name: "Fix name or role of Ana Ruiz" }).click();
    await check("fixing a name");
    await page.getByRole("button", { name: "No longer here: Ana Ruiz" }).click();
    await check("marking someone as gone");
    await context.close();
  });
}
