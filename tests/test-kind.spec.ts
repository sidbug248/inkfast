import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { presets, rescueKinds } from "../src/lib/policies";
import { kindByName } from "../src/lib/rescue-import";
import { ownServer, type OwnServer } from "./support/own-server";

// A Test kind, for trying Inkfast and checking an agent's connection without cluttering real records.
const PORT = 3137;
let server: OwnServer;
let url = "";

test("Test is low risk in every policy, and a pilot's log is never read as test work", () => {
  for (const preset of presets) expect(preset.kinds.test, preset.id).toBe("low");
  expect(kindByName("test", rescueKinds)).toBeNull();
  expect(kindByName("Tests", rescueKinds)).toBeNull();
});

test.describe("on a desk", () => {
  let tried = "";
  let real = "";
  test.beforeEach(async () => {
    server = await ownServer(PORT, "test-kind");
    url = server.url;
    await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
    await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
    tried = await make("Trying Inkfast out", "test");
    real = await make("Café price list", "internal_briefing");
    for (const id of [tried, real]) expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true } })).status).toBe(200);
  });
  test.afterEach(async () => {
    await server.stop();
  });

  test("a test receipt is labelled everywhere, can be signed, but never travels and never passes for a real approval", async ({ page }) => {
    // The desk.
    await go(page, "/");
    await expect(page.locator(`[data-ticket="${tried}"]`).getByTestId("test-mark")).toHaveText("Test");
    await expect(page.locator(`[data-ticket="${real}"]`).getByTestId("test-mark")).toHaveCount(0);

    // The receipt: signed, labelled, and with no way onto a PDF, an email or a badge.
    await go(page, `/receipts/${tried}`);
    await expect(page.getByTestId("test-note")).toHaveText("Test A test receipt. It shows Inkfast working. It isn't a real approval, and it can't go on a PDF, an email or a badge.");
    // Its seal and its signature say test, so neither can be cropped into something that looks real.
    await expect(page.getByTestId("seal")).toHaveAttribute("aria-label", /^Stamp: a test, signed by /);
    await expect(page.getByTestId("seal")).toContainText("Test only");
    await expect(page.locator('[data-field="approved_by"] dt')).toHaveText("Signed, as a test");
    await expect(page.getByText("Signed as a test by Ada Brennan")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stamp it onto a PDF or an email" })).toHaveCount(0);
    const refused = await post(`/api/desk/receipts/${tried}/stamp-pdf`, { name: "test.pdf", base64: "JVBERi0=" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe("A test receipt can't be stamped onto a file, an email or a badge. It isn't a real approval.");
    await go(page, `/receipts/${real}`);
    await expect(page.getByRole("button", { name: "Stamp it onto a PDF or an email" })).toHaveCount(1);
    await expect(page.getByTestId("test-note")).toHaveCount(0);

    // The verify page says it's a test before anything else.
    await go(page, `/verify/${tried}`);
    await expect(page.getByTestId("verify-test")).toHaveText("Test A test receipt. Someone at Fernhill Bakery was trying Inkfast out. It isn't a real approval of anything.");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Only as a test. It checks out, and it isn't a real approval.");
    await expect(page.locator('[data-field="approved_by"] dt')).toHaveText("Signed, as a test");
    await expect(page.getByTestId("seal")).toContainText("Test only");

    // History leaves it out, says so, and shows it, marked, when asked.
    await go(page, "/history");
    const roll = page.locator(".history-roll");
    await expect(roll).toContainText("Café price list");
    await expect(roll).not.toContainText("Trying Inkfast out");
    await expect(page.getByTestId("history-tests-hidden")).toContainText("things that happened to test receipts are left out. Turn on Show test receipts to see them.");
    const before = await page.getByRole("heading", { level: 1 }).innerText();
    await page.getByRole("switch", { name: "Show test receipts" }).check();
    await page.getByRole("button", { name: "Show", exact: true }).click();
    await expect(page).toHaveURL(/tests=1/);
    await expect(roll).toContainText("Trying Inkfast out");
    await expect(roll.getByTestId("history-test").first()).toHaveText("Test");
    expect(await page.getByRole("heading", { level: 1 }).innerText()).not.toBe(before);
    await expect(page.getByTestId("history-tests-hidden")).toHaveCount(0);
    await expect(page.getByTestId("history-tests-shown")).toHaveText("Test receipts are shown, marked Test. The spreadsheet below includes them too.");

    // Exports follow: the spreadsheet leaves tests out unless asked, and marks them when it has them.
    const plain = await (await fetch(`${url}/api/desk/history`)).text();
    expect(plain).toContain("Café price list");
    expect(plain).not.toContain("Trying Inkfast out");
    const withTests = await (await fetch(`${url}/api/desk/history?tests=1`)).text();
    expect(withTests).toContain("Test: Ada Brennan made");


    expect(server.outsideCalls()).toBe("");
  });

  test("the desk's headline counts real work only: a test waiting on the rail doesn't change the week's answer", async ({ page }) => {
    await make("Agent connection check", "test");
    await go(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. Nothing risky went out unsigned.");
    await expect(page.getByTestId("verdict-detail")).toHaveText("Every receipt this week is stamped.");
    await expect(page.getByTestId("tests-left-out-line")).toHaveText("Not counted here: two test receipts. They're on the desk, marked Test.");
    // It still hangs on the rail, marked, for whoever wants to try signing it.
    await expect(page.locator(".ticket", { hasText: "Agent connection check" }).getByTestId("test-mark")).toHaveText("Test");
    await expect(page.getByRole("link", { name: /^Start with/ })).toHaveCount(0);
    // The tally agrees with the headline, and names the tests apart.
    await expect(page.getByTestId("tally-tests")).toHaveText("Test receipts, not counted2");
    await expect(page.locator(".zreport")).toContainText("Waiting for a stamp0");
    await expect(page.locator(".zreport")).toContainText("All receipts this week1");
    // Signing one says what it is.
    await go(page, `/receipts/${await make("Second try", "test")}`);
    await expect(page.locator("[data-approve]")).toHaveText("Sign as a test");
  });

  test("real work can't become a test after it's made, so nothing real drops out of the record", async () => {
    const open = await make("Supplier email summary", "internal_briefing");
    const changed = await post(`/api/desk/receipts/${open}`, { version: 1, draft: { title: "Supplier email summary", kind: "test", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: {} } });
    expect(changed.status).toBe(422);
    expect(((await changed.json()) as { error: string }).error).toBe("Real work can't become a test after it's made, so it can't drop out of your records. To file a test, start a new receipt.");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`test labels pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
      const page = await context.newPage();
      for (const path of ["/", `/receipts/${tried}`, `/verify/${tried}`, "/history?tests=1"]) {
        await go(page, path);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(results.violations.map((v) => v.id), path).toEqual([]);
      }
      await context.close();
    });
  }
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

async function make(title: string, kind: string) {
  const made = await post("/api/desk/receipts", {
    title,
    kind,
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Ingredient costs", checked: true, checked_by: "Ada Brennan" }],
    checks: [{ name: "Totals add up", result: "passed", by: "Ada Brennan" }],
    cost: { total_usd: 2 },
  });
  expect(made.status, await made.clone().text()).toBe(200);
  return ((await made.json()) as { receipt: { id: string } }).receipt.id;
}
