import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { ownServer, type OwnServer } from "./support/own-server";

// A signer can approve a check that's Fail or Unknown as an exception: a reason and a last day, sealed with the
// signature. A failed check then no longer stops the signature. After the last day, the check counts as a fail until
// someone renews it. Each runs on an empty desk of its own.
const PORT = 3139;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "exceptions");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "Baker", can_sign: false } });
  setClock("2026-11-20T15:00:00.000Z");
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });
const reply = async (response: Response) => (await response.json()) as { error: string; fields?: Record<string, string> };
const row = (page: Page, name: string) => page.locator('[data-field="checks"] li', { hasText: name });

/** The desk's own clock, so a test can step past an exception's last day. Only this test's own desk is touched. */
function setClock(at: string) {
  const db = new DatabaseSync(join(server.folder, "desk.db"));
  db.prepare("INSERT INTO settings (key, value) VALUES ('clock', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(at));
  db.close();
}

/** A price list with a failed margin check and a passed check with no evidence: Fail and Unknown. */
async function priceList(sources: unknown[] = [{ title: "Ingredient costs", checked: true, checked_by: "Ada Brennan" }], kind = "internal_briefing") {
  const made = await post("/api/desk/receipts", {
    title: "Café price list",
    kind,
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources,
    checks: [
      { name: "Rye margin above the floor", result: "failed", by: "Ada Brennan", note: "Rye is two cents under the floor" },
      { name: "Totals add up", result: "passed", by: "Ada Brennan" },
    ],
    cost: { total_usd: 2 },
    next: { action: "Raise the rye price", owner: "Ada Brennan" },
  });
  expect(made.status, await made.clone().text()).toBe(200);
  return ((await made.json()) as { receipt: { id: string; status: string } }).receipt;
}

const RYE = { check: "Rye margin above the floor", reason: "The new flour price starts in January. Rye stays as it is until then.", until: "2026-12-31" };

test("the server takes a failed check as an exception only with a reason and a last day, and only for a check that isn't a pass", async () => {
  const { id, status } = await priceList();
  expect(status).toBe("needs_fix");
  const stamp = (extra: Record<string, unknown>) => post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true }, ...extra });
  // Without one, the failed check stops the signature, as it always has.
  const plain = await reply(await stamp({}));
  expect(plain.fields?.blockers).toBe("Rye is two cents under the floor.");
  const cases: [Record<string, unknown>, string][] = [
    [{ exceptions: [{ ...RYE, reason: " " }] }, "Say why “Rye margin above the floor” is approved as an exception. Nothing was signed."],
    [{ exceptions: [{ ...RYE, until: undefined }] }, "For “Rye margin above the floor”: Pick the last day this exception holds. Nothing was signed."],
    [{ exceptions: [{ ...RYE, until: "2026-11-20" }] }, "For “Rye margin above the floor”: Pick a day after today. Nothing was signed."],
    [{ exceptions: [{ ...RYE, until: "2027-11-21" }] }, "For “Rye margin above the floor”: Pick a day no more than a year away. An exception has to be looked at again at least once a year. Nothing was signed."],
    [{ exceptions: [{ ...RYE, check: "Spelling" }] }, "“Spelling” isn't a check on this receipt that's Fail or Unknown, so it can't be approved as an exception. Nothing was signed."],
    [{ exceptions: [RYE, RYE] }, "“Rye margin above the floor” is listed twice. Nothing was signed."],
    [{ exceptions: [{ ...RYE, reason: "x".repeat(501) }] }, "Keep the reason for “Rye margin above the floor” to 500 characters at most. Nothing was signed."],
    [{ exceptions: [{ ...RYE, tier: "low" }] }, "Each exception takes a check, a reason and a last day. Nothing was signed."],
  ];
  for (const [extra, message] of cases) {
    const refused = await stamp(extra);
    expect(refused.status, message).toBe(422);
    expect((await reply(refused)).fields?.exceptions).toBe(message);
  }
  // Someone who can't sign this can't sign it with an exception either.
  expect((await reply(await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Ortiz", next: { finished: true }, exceptions: [RYE] }))).fields?.approver).toBeTruthy();

  const signed = await stamp({ exceptions: [RYE] });
  expect(signed.status, await signed.clone().text()).toBe(200);
  const receipt = ((await signed.json()) as { receipt: { approved_by: Record<string, unknown> } }).receipt;
  expect(receipt.approved_by.exceptions).toEqual([RYE]);
  // It's sealed with the signature: the outside checker rechecks it.
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(checkProof(proof)).toEqual([]);
  expect(server.outsideCalls()).toBe("");
});

test("an exception covers checks only: anything else in the way still stops the signature", async () => {
  // High-risk work needs every source checked before it is signed.
  const { id } = await priceList([{ title: "Ingredient costs", checked: false }], "financial_forecast");
  const refused = await reply(await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true }, exceptions: [RYE] }));
  expect(refused.fields?.blockers).toContain("Not checked yet: Ingredient costs.");
  expect(refused.fields?.blockers).not.toContain("Rye");
});

test("a receipt that needs a fix only because of its checks can be signed with them approved as exceptions", async ({ page }) => {
  const { id } = await priceList();
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("except-offer")).toContainText("someone who can sign this can still approve it");
  await page.getByRole("button", { name: "Sign it with an exception" }).click();
  const form = page.getByTestId("exception-checks");
  // The failed check has to be one, and it starts chosen. The one with no evidence is up to the signer.
  await expect(form.getByRole("checkbox", { name: /Approve “Rye margin above the floor” as an exception/ })).toBeChecked();
  await expect(form.getByRole("checkbox", { name: /Approve “Totals add up” as an exception/ })).not.toBeChecked();
  await expect(form).toContainText("It's marked passed, but no evidence is attached.");
  // Leaving the failed one out, or its reason, is caught here first, and focus goes to it.
  await form.getByRole("checkbox", { name: /Rye margin/ }).uncheck();
  await page.getByRole("radio", { name: "Nothing next, this is finished." }).check();
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.locator("#exception-on-error-0")).toHaveText("“Rye margin above the floor” failed. Approve it as an exception, or fix it, before this is signed.");
  await expect(page.locator("#exception-on-0")).toBeFocused();
  await form.getByRole("checkbox", { name: /Rye margin/ }).check();
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.locator("#exception-reason-error-0")).toHaveText("Say why you're approving it anyway.");
  await page.getByLabel("Why approve “Rye margin above the floor” anyway?").fill(RYE.reason);
  await page.getByLabel("Last day of the exception on “Rye margin above the floor”").fill(RYE.until);
  await page.getByRole("button", { name: "Approve and stamp" }).click();

  await expect(row(page, "Rye margin above the floor").getByTestId("check-outcome")).toHaveText("Approved exception:");
  await expect(row(page, "Rye margin above the floor").getByTestId("exception-note")).toHaveText(`Ada Brennan approved this as an exception. Why: ${RYE.reason} It holds until Dec 31, 2026.`);
  await expect(row(page, "Totals add up").getByTestId("check-outcome")).toHaveText("Unknown:");
  await expect(page.getByTestId("signed-with-exceptions")).toHaveText("Signed with one check approved as an exception. Each one says why, and until when.");
  await expect(page.getByTestId("exception-rail")).toContainText("An approved exception on “Rye margin above the floor”");

  await go(page, `/verify/${id}`);
  await expect(page.locator(".verify-facts")).toContainText("Checks: 1 approved exception, 1 unknown.");
  await expect(page.locator(".verify-facts")).toContainText(`Ada Brennan approved “Rye margin above the floor” as an exception, though it didn't pass. Why: ${RYE.reason} It holds until Dec 31, 2026.`);
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("“Rye margin above the floor” was approved as an exception until Dec 31, 2026.");
  expect(server.outsideCalls()).toBe("");
});

test("after its last day the check is a fail until someone renews it, and with two exceptions a renewal says which", async ({ page }) => {
  const { id } = await priceList();
  const totals = { check: "Totals add up", reason: "The till export is late. Ada added them by hand.", until: "2027-01-15" };
  expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true }, exceptions: [RYE, totals] })).status).toBe(200);
  setClock("2027-01-01T15:00:00.000Z");
  await go(page, `/receipts/${id}`);
  await expect(row(page, "Rye margin above the floor").getByTestId("check-outcome")).toHaveText("Fail:");
  await expect(row(page, "Rye margin above the floor").getByTestId("exception-note")).toContainText("It held until Dec 31, 2026 and has run out");
  await expect(row(page, "Totals add up").getByTestId("check-outcome")).toHaveText("Approved exception:");
  await go(page, `/verify/${id}`);
  await expect(page.locator("#verify-answer")).toHaveText("Signed, but an approved exception on it has run out.");

  // Two exceptions: a renewal has to say which.
  const unnamed = await post(`/api/desk/receipts/${id}/renew-exception`, { by: "Ada Brennan", until: "2027-03-31" });
  expect(unnamed.status).toBe(422);
  expect((await reply(unnamed)).error).toBe("Say which check's exception to renew.");
  expect((await reply(await post(`/api/desk/receipts/${id}/renew-exception`, { by: "Ada Brennan", until: "2027-03-31", check: "Spelling" }))).error).toBe("“Spelling” has no approved exception to renew.");

  await go(page, `/receipts/${id}`);
  const renew = page.getByTestId("renew-exception");
  await expect(renew).toHaveCount(1);
  await renew.getByLabel("New last day for “Rye margin above the floor”").fill("2027-03-31");
  await renew.getByRole("button", { name: "Renew the exception" }).click();
  await expect(row(page, "Rye margin above the floor").getByTestId("check-outcome")).toHaveText("Approved exception:");
  await expect(row(page, "Rye margin above the floor").getByTestId("exception-note")).toContainText("Ada Brennan renewed it on Jan 1, 2027, until Mar 31, 2027.");
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Ada Brennan renewed the approved exception for the check “Rye margin above the floor” on “Café price list”, until Mar 31, 2027. It had run out.");
  // The renewal chains onto the seal; what was signed didn't change.
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(checkProof(proof)).toEqual([]);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`signing with an exception passes axe and fits a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const { id } = await priceList();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    await go(page, `/receipts/${id}`);
    await page.getByRole("button", { name: "Sign it with an exception" }).click();
    await page.getByRole("checkbox", { name: /Totals add up/ }).check();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    // "Not now" closes it, and focus goes back to the button that opened it.
    await page.getByRole("button", { name: "Not now" }).click();
    await expect(page.getByRole("button", { name: "Sign it with an exception" })).toBeFocused();
    await context.close();
  });
}
