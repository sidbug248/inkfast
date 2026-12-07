import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// "Replaced by", in a browser, on a real empty desk of its own.
const PORT = 3127;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "replaces");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Acme Foods", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ana Ruiz", role: "Finance Analyst", can_sign: false } });
  await post("/api/desk/setup", { person: { name: "Sam Cole", role: "Finance Director", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

async function signedThenWithdrawn() {
  const made = await post("/api/desk/receipts", { title: "Price list for Alder Street", summary: "The spring price list.", kind: "internal_briefing", team: "Sales", made_by: { name: "Ana Ruiz" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 }, outcome: { type: "decision", summary: "Go with the spring prices.", private: false } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  expect((await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Ana Ruiz", next: { finished: true } })).status).toBe(200);
  expect((await post(`/api/desk/receipts/${receipt.id}/withdraw`, { reason: "Two prices were wrong", by: "Sam Cole" })).status).toBe(200);
  return receipt.id;
}

test("a withdrawn receipt offers its replacement, and both sides show the link once it's signed", async ({ page }) => {
  const old = await signedThenWithdrawn();
  await go(page, `/verify/${old}`);
  await expect(page.locator(".verify-facts")).toContainText("Ask Acme Foods which receipt replaced it.");
  await expect(page.getByTestId("replaced-by")).toHaveCount(0);

  await go(page, `/receipts/${old}`);
  await page.getByRole("link", { name: "Make its replacement" }).click();
  await expect(page).toHaveURL(`${url}/receipts/new?replaces=${old}`);
  // It starts from the old receipt's words, and says what it replaces.
  await expect(page.locator("#d-title")).toHaveValue("Price list for Alder Street");
  await expect(page.locator("#d-summary")).toHaveValue("The spring price list.");
  await expect(page.locator("#d-kind")).toHaveValue("internal_briefing");
  // What it produced comes along too, so a replaced decision is still a decision.
  await expect(page.locator("#d-outcome-type")).toHaveValue("decision");
  await expect(page.locator("#d-outcome")).toHaveValue("Go with the spring prices.");
  await expect(page.getByLabel("The decision, and why")).toBeVisible();
  await expect(page.getByText("What is being decided?")).toBeVisible();
  await expect(page.getByTestId("replaces-note")).toContainText("This replaces Price list for Alder Street, which was withdrawn.");
  await page.locator("#d-title").fill("Price list for Alder Street, corrected");
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  const next = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByTestId("replaces")).toHaveText("Replaces an earlier receipt, which was withdrawn.");
  await expect(page.getByTestId("replaces").getByRole("link")).toHaveAttribute("href", `/receipts/${old}`);

  // Until the new one is signed, the old link points nowhere new.
  await go(page, `/receipts/${old}`);
  await expect(page.getByTestId("replaced-by")).toContainText("Price list for Alder Street, corrected");
  await expect(page.getByTestId("replaced-by")).toContainText("Not signed yet, so the old verify page doesn't link to it yet.");
  await expect(page.getByRole("link", { name: "Make its replacement" })).toHaveCount(0);
  await go(page, `/verify/${old}`);
  await expect(page.getByTestId("replaced-by")).toHaveCount(0);

  expect((await post(`/api/desk/receipts/${next}/stamp`, { approver: "Ana Ruiz", next: { finished: true } })).status).toBe(200);
  await go(page, `/receipts/${old}`);
  await expect(page.getByTestId("replaced-by")).toContainText("Signed. The old verify page still says No, and now links to it.");

  // Someone holding the old link is told No, and where to look instead. The link carries the new fingerprint.
  await go(page, `/verify/${old}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. This work was withdrawn.");
  await expect(page.getByTestId("replaced-by")).toContainText(/Acme Foods replaced it with a newer receipt, which Ana Ruiz signed on \w{3} \d+, \d{4}\./);
  await expect(page.locator(".verify-facts")).not.toContainText("which receipt replaced it");
  await page.getByRole("link", { name: "See the receipt that replaced it" }).click();
  await expect(page).toHaveURL(new RegExp(`/verify/${next}\\?fp=[0-9a-f]{64}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Signed, but nobody recorded its sources or checks.");
  await expect(page.getByTestId("replaces").getByRole("link")).toHaveAttribute("href", `/verify/${old}`);
  expect(server.outsideCalls()).toBe("");
});

test("the form refuses to replace work that wasn't withdrawn", async ({ page }) => {
  const made = await post("/api/desk/receipts", { title: "Still open", kind: "internal_briefing", made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  // The page ignores an address that names open work: it's an ordinary new receipt.
  await go(page, `/receipts/new?replaces=${receipt.id}`);
  await expect(page.getByTestId("replaces-note")).toHaveCount(0);
  await expect(page.locator("#d-title")).toHaveValue("");
  const reply = await post("/api/desk/receipts", { title: "Sneaky", kind: "internal_briefing", made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 }, replaces: receipt.id });
  expect(reply.status).toBe(422);
  expect(((await reply.json()) as { error: string }).error).toBe("Only withdrawn work can be replaced. Withdraw the old receipt first.");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the replacement screens pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const old = await signedThenWithdrawn();
    const made = await post("/api/desk/receipts", { title: "Price list, corrected", kind: "internal_briefing", made_by: { name: "Ana Ruiz" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 5 }, replaces: old });
    const { receipt } = (await made.json()) as { receipt: { id: string } };
    await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Ana Ruiz", next: { finished: true } });
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    for (const path of [`/receipts/${old}`, `/verify/${old}`, `/receipts/${receipt.id}`, `/verify/${receipt.id}`, `/receipts/new?replaces=${old}`]) {
      await go(page, path);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => `${path}: ${v.id}`)).toEqual([]);
      expect(await page.locator("body").innerText()).not.toContain("—");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${path} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    }
    await context.close();
  });
}
