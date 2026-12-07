import { doorAllows } from "../scripts/share-door.mjs";
import { expect, test, open } from "./helpers";

// History: everything that happened on the desk, read from its own log. Nothing on it changes anything.

test("History is a tab after Policy, opens on this week, newest first, a day to a heading", async ({ page }) => {
  await open(page, "/history");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["This week", "Pilot rescue", "Cost per outcome", "Policy", "History", "Setup"]);
  await expect(nav.getByRole("link", { name: "History" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".question")).toHaveText("Can I see everything that happened this week?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("32 things happened this week.");
  await expect(page.getByTestId("history-week")).toHaveText("Week of Nov 2 to Nov 6, 2026. This is the desk's own record of what happened. It can't be changed, and nothing on this page changes anything.");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Friday, Nov 6", "Thursday, Nov 5", "Wednesday, Nov 4", "Tuesday, Nov 3", "Monday, Nov 2"]);
  const first = page.locator(".history-list li").first();
  await expect(first).toHaveText("9:05 AMDele Adeyemi made “Allergen FAQ for retail partners”. Open it: Allergen FAQ for retail partners");
  await expect(first.getByRole("link")).toHaveAttribute("href", "/receipts/r-1040");
  await expect(page.locator(".history-list li").nth(1)).toContainText("Ben Aldous changed “Price-increase letter to wholesale accounts”.");
  await expect(page.locator(".history-roll")).toContainText("Sharing verify links was turned on.");
  // Read-only: the one button narrows what's shown, and the only form is sent as an ordinary address.
  await expect(page.locator("main button")).toHaveText(["Show"]);
  await expect(page.locator("main form")).toHaveAttribute("method", "get");
  // The verify-only door never lets it out.
  expect(doorAllows("GET", "/history")).toBe(false);
  expect(doorAllows("GET", "/api/desk/history")).toBe(false);
});

test("who and what narrow it down, and older weeks are a link away", async ({ page }) => {
  await open(page, "/history");
  await page.locator("#history-who").selectOption("Grace Lindqvist");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/\/history\?who=Grace\+Lindqvist&what=&waiting=$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Seven of 32 things this week match.");
  await expect(page.locator(".history-list li")).toHaveCount(7);
  await page.locator("#history-who").selectOption("");
  await page.locator("#history-what").selectOption("signed");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Eight of 32 things this week match.");
  await page.getByRole("link", { name: "Show everything" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("32 things happened this week.");

  await page.getByRole("link", { name: "The week before" }).click();
  await expect(page).toHaveURL(/\/history\?week=2026-10-26$/);
  await expect(page.locator(".question")).toHaveText("Can I see everything that happened that week?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ten things happened that week.");
  await expect(page.locator(".history-roll")).toContainText("Priya Raman changed the policy from Light to Standard. Open work follows the new policy, and signed work keeps the tier it was signed under.");
  await expect(page.locator(".history-roll")).toContainText("Grace Lindqvist was added to the desk as a named approver.");
  await page.getByRole("link", { name: "Back to this week" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("32 things happened this week.");
  // Work from the stalled pilot says where it came from, in the week it was made.
  await open(page, "/history?week=2026-07-13");
  await expect(page.locator(".history-roll")).toContainText("was made during the pilot");
});

test("the download is a spreadsheet of what's on screen, and can't run as a formula", async ({ page, request }) => {
  const reply = await request.get("/api/desk/history?what=signed");
  expect(reply.status()).toBe(200);
  expect(reply.headers()["content-type"]).toBe("text/csv; charset=utf-8");
  expect(reply.headers()["content-disposition"]).toBe('attachment; filename="receipts-history-2026-11-02.csv"');
  const rows = (await reply.text()).trim().split("\r\n");
  expect(rows[0]).toBe("Date,Time,Who,What happened,About");
  expect(rows).toHaveLength(9);
  expect(rows[1]).toBe('"Nov 5, 2026",11:20 AM,Grace Lindqvist,Grace Lindqvist signed “Cold-chain carrier comparison”.,Cold-chain carrier comparison');
  await open(page, "/history?what=signed");
  await expect(page.getByRole("link", { name: "Download this as a spreadsheet (CSV)" })).toHaveAttribute("href", "/api/desk/history?what=signed");
  // A title someone typed as a formula comes out as text.
  const made = await request.post("/api/desk/receipts", { data: { title: "=HYPERLINK(\"http://example.com\")", kind: "internal_briefing", made_by: { name: "Priya Raman" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 1 } } });
  expect(made.status()).toBe(200);
  const sheet = await (await request.get("/api/desk/history?what=made")).text();
  expect(sheet).toContain(`"'=HYPERLINK(""http://example.com"")"`);
  expect(sheet.split("\r\n").some((row) => row.split(",").some((cell) => /^[=+@]/.test(cell)))).toBe(false);
});

test("each receipt ends with what happened to it, and a private update never shows its words", async ({ page, request }) => {
  await open(page, "/receipts/r-1038");
  const history = page.getByTestId("receipt-history");
  await expect(history.getByRole("heading", { level: 2 })).toHaveText("What happened to this receipt");
  await expect(history.locator(".history-list li")).toHaveText([
    "Nov 4, 2026, 10:00 AMBen Aldous made it.",
    "Nov 4, 2026, 3:30 PMGrace Lindqvist attached evidence to the check “Every price matches the approved price list” on it.",
    "Nov 4, 2026, 4:05 PMPriya Raman attached evidence to the check “Delivery promises match the coverage map” on it.",
    "Nov 5, 2026, 9:15 AMGrace Lindqvist signed it.",
  ]);
  const added = await request.post("/api/desk/receipts/r-1038/add", { data: { field: "update", value: { text: "Margin was 42 percent", private: true }, by: "Priya Raman" } });
  expect(added.status()).toBe(200);
  await open(page, "/receipts/r-1038");
  await expect(history.locator(".history-list li").last()).toContainText("Priya Raman added an update to it, after it was signed. What was signed didn't change.");
  await open(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Priya Raman added an update to “Wholesale proposal for Alder Street Grocers”, after it was signed.");
  await expect(page.locator("main")).not.toContainText("42 percent");
  expect(await (await request.get("/api/desk/history")).text()).not.toContain("42 percent");
});

test("Waiting on narrows the week to receipts waiting on one person now, and says it's a chosen name", async ({ page }) => {
  await open(page, "/history");
  await page.locator("#history-waiting").selectOption("Grace Lindqvist");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/\/history\?who=&what=&waiting=Grace\+Lindqvist$/);
  await expect(page.getByTestId("history-waiting-shown")).toHaveText("Only receipts waiting on Grace Lindqvist now: to sign, to fix or to take the next step. Grace Lindqvist is the name you chose, not a login.");
  // Grace has two receipts to sign. Every line left is about one of them.
  const links = page.locator(".history-list a");
  await expect(links.first()).toBeVisible();
  for (const href of await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")))) expect(["/receipts/r-1039", "/receipts/r-1040"]).toContain(href);
  // The spreadsheet carries the same choice.
  await expect(page.getByRole("link", { name: "Download this as a spreadsheet (CSV)" })).toHaveAttribute("href", "/api/desk/history?waiting=Grace+Lindqvist");
  // Someone nothing is waiting on gets a plain empty page, and a way back to everything.
  await open(page, "/history?waiting=Mei+Tanaka");
  await expect(page.getByTestId("history-empty")).toHaveText("Nothing this week matches. Choose Everyone, Everything and Anyone to see it all.");
  await page.getByRole("link", { name: "Show everything" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("32 things happened this week.");
});
