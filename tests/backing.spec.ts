import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// A seal proves a receipt hasn't changed since it was signed. It doesn't prove anything was behind the work,
// so signed work with no sources or checks on record never gets a plain yes, here or on Home.
const PORT = 3129;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "backing");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Acme Foods", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Mo Test", role: "Founder", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

/** Low-risk work, so its maker signs it. Only what's behind it changes from test to test. */
async function signed(over: Record<string, unknown>) {
  const made = await post("/api/desk/receipts", { title: "Quarterly memo", kind: "internal_briefing", made_by: { name: "Mo Test" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 4 }, ...over });
  expect(made.status).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  const stamp = await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Mo Test", next: { finished: true } });
  expect(stamp.status).toBe(200);
  const { receipt: done } = (await stamp.json()) as { receipt: { stamp: { digest: string } } };
  return { id: receipt.id, digest: done.stamp.digest };
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
};

test("signed work with no sources or checks says so on its verify page, never a plain yes", async ({ page }) => {
  const { id, digest } = await signed({});
  await go(page, `/verify/${id}?fp=${digest}`);
  const answer = page.locator("#verify-answer");
  await expect(answer).toHaveText("Signed, but nobody recorded its sources or checks.");
  await expect(answer).toHaveAttribute("data-verdict", "ok");
  await expect(page.locator(".verify-facts")).toContainText("Nobody recorded what this work was based on, so there are no sources to look at.");
  await expect(page.locator(".verify-facts")).toContainText("Nobody recorded any checks, so nothing here says the work was tested before it was signed.");
  // Its maker signed it, which the policy allows for low-risk work. The page says so, so it isn't taken for a second look.
  await expect(page.locator(".verify-facts")).toContainText("The person who made it also signed it. Their policy allows that for low-risk work, so nobody else had to sign.");
  // The seal still matches, so the light still shows its watermark. Only the words change.
  await expect(page.getByTestId("hold")).toBeVisible();
  await page.getByRole("switch", { name: /Plain language/ }).check();
  await expect(answer).toHaveText("Signed, but no one wrote down what it was based on or how it was checked.");
  await expect(page.locator(".verify-facts")).toContainText("No one wrote down where this work came from.");
});

test("it names which one is missing, and work with both on record keeps its yes", async ({ page }) => {
  const noSources = await signed({ checks: [{ name: "Totals add up", result: "passed", by: "Mo Test" }] });
  await go(page, `/verify/${noSources.id}?fp=${noSources.digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Signed, but nobody recorded its sources.");
  const noChecks = await signed({ sources: [{ title: "Q3 ledger", checked: true, checked_by: "Mo Test" }] });
  await go(page, `/verify/${noChecks.id}?fp=${noChecks.digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Signed, but nobody recorded any checks.");
  // A private source is still a source. It's hidden from the link, not missing.
  const backed = await signed({ sources: [{ title: "Payroll export", private: true, checked: true, checked_by: "Mo Test" }], checks: [{ name: "Totals add up", result: "passed", by: "Mo Test" }] });
  await go(page, `/verify/${backed.id}?fp=${backed.digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Yes. A named person signed it.");
  await expect(page.locator("#verify-answer")).not.toHaveAttribute("data-thin", "");
});

test("Home and the receipt say which signed work has nothing on record behind it", async ({ page }) => {
  const { id } = await signed({});
  await signed({ title: "Backed memo", sources: [{ title: "Q3 ledger", checked: true, checked_by: "Mo Test" }], checks: [{ name: "Totals add up", result: "passed", by: "Mo Test" }] });
  await go(page, "/");
  // No plain yes: the answer itself says what's missing behind the signatures.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing went out unsigned. One signed receipt is missing its sources or checks.");
  await expect(page.getByTestId("thin-line")).toHaveText("The note on it says which is missing.");
  await page.getByRole("switch", { name: /View as list/ }).check();
  await expect(page.locator(".roll .line", { hasText: "Quarterly memo" })).toContainText("Signed with no sources or checks on record");
  await expect(page.locator(".roll .line", { hasText: "Backed memo" })).not.toContainText("on record");
  // On a phone, the little seal on the card never covers the card's warning.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("switch", { name: /View as list/ }).uncheck();
  const card = page.locator(".spiked .ticket", { hasText: "Quarterly memo" });
  const seal = await card.locator(".mini-seal").boundingBox();
  const note = await card.locator(".line-alert span").boundingBox();
  expect(seal && note && note.x + note.width <= seal.x + 2).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("thin-note")).toHaveText("Signed with no sources or checks on record. Its verify page says so too.");
  await expect(page.getByTestId("self-signed")).toHaveText("Mo Test made this and signed it. The policy allows that for low-risk work, so nobody else had to sign.");
});
