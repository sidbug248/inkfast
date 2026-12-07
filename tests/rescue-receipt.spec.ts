import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";
import { pilotBody } from "./support/pilot";

// A rebuilt receipt says where every part came from, and keeps the log's claims as claims.
const PORT = 3124;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "rescue-receipt");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function bringIn() {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } });
  const reply = await post("/api/desk/rescues", pilotBody({ answers: { kinds: { "AP coding": "internal_analysis" } }, by: "Sam Ortiz" }));
  return ((await reply.json()) as { rescue: { id: string; receipts: string[] } }).rescue;
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const field = (page: Page, name: string) => page.locator(`[data-field="${name}"]`);

test("every part says where it came from, and nothing reads as signed", async ({ page }) => {
  const { id, receipts } = await bringIn();
  await go(page, `/receipts/${receipts[1]}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("First 200 coded invoices");
  await expect(page.locator(".rebuilt-mark")).toHaveText("Rebuilt copy");
  await expect(page.locator(".receipt-head")).toContainText(`Receipt ${receipts[1].toUpperCase()}. Rebuilt from the pilot log, row 3, dated Aug 18, 2026.`);
  await expect(field(page, "work")).toContainText("The pilot log gives no description.");
  await expect(field(page, "work")).toContainText("Finance. Made by Jordan Lee, says the pilot log.");
  await expect(field(page, "made_with")).toContainText("From the pilot log.");
  await expect(field(page, "sources")).toContainText("July invoice batch.xlsx");
  await expect(field(page, "sources")).toContainText(/Not checked on this desk\. Matched by file name to a file you brought in, fingerprint [0-9a-f]{4} [0-9a-f]{4}\. The file stays where you keep it\./);
  // Today's tier from policy, the person's match, and the break beside it.
  await expect(field(page, "risk_tier")).toContainText("Medium");
  await expect(field(page, "risk_tier")).toContainText("Worked out today by the Standard policy. No AI tool can change it.");
  await expect(field(page, "risk_tier")).toContainText(/The pilot log says “AP coding”\. Sam Ortiz matched it to Internal analysis on \w{3} \d+, \d{4}\./);
  await expect(page.getByTestId("tier-when-it-ran")).toHaveText(/Missing when it ran\s*The pilot ran without a policy, so nobody set a tier\. The pilot log calls this low\. That isn't used: policy sets the tier\./);
  await expect(field(page, "checks")).toContainText("The pilot log says: Spot check of 40 against the controller's coding, 34 right");
  await expect(field(page, "checks")).toContainText("Not rerun here, so it doesn't count as a check.");
  await expect(field(page, "approved_by")).toContainText("No signature. The pilot log names Dana Okafor as approver, but nothing was signed.");
  await expect(field(page, "cost")).toContainText("$1,250");
  await expect(field(page, "cost")).toContainText("From the pilot log.");
  await expect(field(page, "outcome")).toContainText("The pilot log left this blank.");
  await expect(field(page, "stamp")).toContainText("Can't be stamped.");
  await expect(page.getByRole("button", { name: /Approve and stamp/ })).toHaveCount(0);
  await expect(page.getByText(/Inkfast rebuilt this from the pilot log Sam Ortiz brought in on/)).toBeVisible();
  await expect(page.getByRole("link", { name: "See the four-week plan" })).toHaveAttribute("href", `/rescue/${id}#plan-title`);
  await expect(page.getByRole("link", { name: "Back to the rescue report" })).toHaveAttribute("href", `/rescue/${id}`);
  await expect(page.getByRole("link", { name: "Make a receipt for new work" })).toHaveAttribute("href", "/receipts/new");
  await expect(page.getByRole("link", { name: "Download the pilot log as it was brought in" })).toBeVisible();
});

test("a word nobody matched says so, and its tier counts as high", async ({ page }) => {
  const { receipts } = await bringIn();
  await go(page, `/receipts/${receipts[3]}`);
  await expect(field(page, "risk_tier")).toContainText("High");
  await expect(field(page, "risk_tier")).toContainText("The pilot log says “forecast”. Nobody has said which kind that is.");
  await expect(field(page, "cost")).toContainText("The pilot log says \u201cTBD\u201d here, which isn't a cost Inkfast can read.");
  await go(page, `/receipts/${receipts[4]}`);
  await expect(field(page, "risk_tier")).toContainText("The pilot log says “vendor review”, which matches Vendor and contract reviews by name.");
  await expect(field(page, "next")).toContainText("The pilot log names a next step, but nobody to own it.");
  await expect(field(page, "next")).toContainText("The pilot log says: Decide whether to keep going");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`a rebuilt receipt passes axe and fits a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const { receipts } = await bringIn();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    await go(page, `/receipts/${receipts[1]}`);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    expect(await page.locator("body").innerText()).not.toContain("—");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
    await context.close();
  });
}
