import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { ownServer, type OwnServer } from "./support/own-server";

// What was found by hand on a real desk. All of this runs on an empty desk of its own.
const PORT = 3112;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "feedback");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) =>
  fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function setUpDesk() {
  await post("/api/desk/setup", { company: { name: "Acme Foods", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Mo Test", role: "Founder", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Cole", role: "Finance Director", can_sign: true } });
}

async function makeReceipt(over: Record<string, unknown> = {}) {
  const reply = await post("/api/desk/receipts", {
    title: "Quarterly memo",
    kind: "internal_briefing",
    made_with: { missing: true, reason: "Nobody recorded which tool made this." },
    sources: [],
    checks: [],
    cost: { total_usd: 40 },
    outcome: null,
    ...over,
  });
  expect(reply.status).toBe(200);
  return ((await reply.json()) as { receipt: { id: string } }).receipt.id;
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

/** A bug found by hand: a line that starts with a period, or holds nothing but punctuation. */
const strayLines = async (page: Page) => {
  const text = await page.locator("main").innerText();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[.,;:]/.test(line) || (line.length > 0 && /^[\s\p{P}]+$/u.test(line) && line !== "+"));
};

test.describe("item 7: no stray period, wherever optional fields are joined", () => {
  test("a receipt with every optional field blank prints no line that starts with a period", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt();
    await go(page, `/receipts/${id}`);
    await expect(page.locator('[data-field="work"]')).not.toContainText(".");
    await expect(page.locator('[data-field="cost"]')).toContainText("$40");
    expect(await strayLines(page)).toEqual([]);

    await go(page, `/verify/${id}`);
    expect(await strayLines(page)).toEqual([]);
  });

  test("a maker with no team reads as a clean sentence on the receipt and on both Home views", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ made_by: { name: "Mo Test" } });
    await go(page, `/receipts/${id}`);
    await expect(page.locator('[data-field="work"] .field-note')).toHaveText("Made by Mo Test.");

    await go(page, "/");
    await expect(page.locator(`[data-ticket="${id}"] .ticket-sub`)).toHaveText("Made by Mo Test.");
    expect(await strayLines(page)).toEqual([]);

    await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
    await expect(page.locator(".line-sub").first()).toHaveText("Made by Mo Test.");
    expect(await strayLines(page)).toEqual([]);
  });

  test("a team with no maker now shows, on its own, and no maker or team shows no empty line on Home", async ({ page }) => {
    await setUpDesk();
    const teamOnly = await makeReceipt({ team: "Finance" });
    const neither = await makeReceipt({ title: "Second memo" });
    await go(page, `/receipts/${teamOnly}`);
    await expect(page.locator('[data-field="work"] .field-note')).toHaveText("Finance.");

    await go(page, "/");
    await expect(page.locator(`[data-ticket="${teamOnly}"] .ticket-sub`)).toHaveText("Finance.");
    await expect(page.locator(`[data-ticket="${neither}"] .ticket-sub`)).toHaveCount(0);
    expect(await strayLines(page)).toEqual([]);
  });

  test("every way of filling the cost note reads as a sentence", async ({ page }) => {
    await setUpDesk();
    for (const [cost, words] of [
      [{ total_usd: 40, hours: 1 }, "1 hour of people's time. People's hours aren't in the dollars. Not recorded: tokens and tool fees."],
      [{ total_usd: 40, tokens: 62000 }, "62,000 tokens. Not recorded: tool fees and people's hours."],
      [{ total_usd: 40, tool_fees_usd: 9, hours: 8.5, tokens: 100 }, "100 tokens, $9 in tool fees, 8.5 hours of people's time. People's hours aren't in the dollars."],
      [{ total_usd: 40, private: true }, "Not recorded: tokens, tool fees and people's hours. Private: hidden on verify links."],
    ] as const) {
      const id = await makeReceipt({ cost });
      await go(page, `/receipts/${id}`);
      await expect(page.locator('[data-field="cost"] .field-note')).toHaveText(words);
    }
    const dollarsOnly = await makeReceipt({ cost: { total_usd: 40 } });
    await go(page, `/receipts/${dollarsOnly}`);
    await expect(page.locator('[data-field="cost"] .field-note')).toHaveText("Not recorded: tokens, tool fees and people's hours.");
  });
});

test.describe("a new check starts as not run yet", () => {
  test("typing a check's name doesn't pass it, on the first row or an added one", async ({ page }) => {
    await setUpDesk();
    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Vendor review");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");

    const results = page.getByLabel("Result");
    await expect(results.first()).toHaveValue("not_run");
    await page.getByLabel("What was checked").first().fill("Totals tie out");
    await expect(results.first()).toHaveValue("not_run");

    await page.getByRole("button", { name: "Add another check" }).click();
    await expect(results.nth(1)).toHaveValue("not_run");
  });

  test("a check nobody marked holds the stamp back, and says what to do", async ({ page }) => {
    await setUpDesk();
    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Vendor review");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
    await page.getByLabel("What was checked").first().fill("Totals tie out");
    await expect(page.getByTestId("form-status")).toContainText("This can't be stamped yet");
    await expect(page.locator(".rail-stops")).toContainText("Not run yet: Totals tie out.");
  });

  test("marking it passed by hand clears the way", async ({ page }) => {
    await setUpDesk();
    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Vendor review");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
    await page.getByLabel("What was checked").first().fill("Totals tie out");
    await page.getByLabel("Result").first().selectOption("passed");
    await expect(page.getByTestId("form-status")).toContainText("This will wait for a stamp");
    await page.getByLabel("AI tool").fill("Claude");
    await page.getByLabel("Total, in dollars").fill("5");
    await page.getByRole("button", { name: "Save this receipt" }).click();
    // Marked passed, with nothing attached yet: it shows as unknown until evidence is.
    await expect(page.locator('[data-field="checks"]')).toContainText("Unknown: Totals tie out");
  });

  test("an empty check row still doesn't count as a check", async ({ page }) => {
    await setUpDesk();
    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Vendor review");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
    await expect(page.getByTestId("form-status")).toContainText("This will wait for a stamp");
  });

  test("editing a receipt keeps the results it already has", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ made_by: { name: "Mo Test" }, checks: [{ name: "Totals tie out", result: "passed", by: "Sam Cole" }] });
    await go(page, `/receipts/${id}/edit`);
    await expect(page.getByLabel("Result").first()).toHaveValue("passed");
  });
});

test.describe("item 1: policy is part of Setup", () => {
  const AxeBuilder = async () => (await import("@axe-core/playwright")).default;

  test("Setup asks who, then how much checking, then sharing, then backups, and a new desk says Standard", async ({ page }) => {
    await setUpDesk();
    await go(page, "/setup");
    const titles = await page.locator(".paper-title").allInnerTexts();
    expect(titles).toEqual(["Who's on this desk", "How much checking does your work need?", "Share verify links on your network?", "AI agents that file drafts", "Backups"]);
    await expect(page.locator(".home-detail")).toContainText("Your policy is Standard.");
    await expect(page.getByRole("radio", { name: "Standard" })).toBeChecked();
    await expect(page.locator(".preset-current")).toHaveText("Your policy now");
    await expect(page.getByRole("link", { name: "See exactly what each one asks for" })).toHaveAttribute("href", "/policy");
  });

  test("the default never stands in the way of starting", async ({ page }) => {
    await setUpDesk();
    await go(page, "/setup");
    await expect(page.getByRole("button", { name: /^Use (Light|Standard|Strict)$/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Make your first receipt" }).click();
    await expect(page).toHaveURL(/\/receipts\/new/);
  });

  test("choosing here by keyboard moves open work, leaves signed work, and shows on the Policy tab", async ({ page }) => {
    await setUpDesk();
    const open = await makeReceipt({ title: "Vendor memo", kind: "vendor_review" });
    const signed = await makeReceipt({ title: "Signed memo", kind: "vendor_review" });
    const stamp = await post(`/api/desk/receipts/${signed}/stamp`, { approver: "Sam Cole", next: { action: "File it", owner: "Mo Test", by: "2026-12-01" } });
    expect(stamp.status).toBe(200);

    await go(page, "/setup");
    await page.getByRole("radio", { name: "Standard" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: "Strict" })).toBeChecked();
    await expect(page.locator(".policy-change")).toContainText("One open receipt moves: Vendor memo, from Medium to High.");
    await expect(page.locator(".policy-change")).toContainText("Stamped receipts keep the tier they were signed under.");
    await expect(page.locator(".home-detail")).toContainText("Your policy is Standard.");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Use Strict" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Strict is now your policy." })).toBeFocused();
    await expect(page.locator(".home-detail")).toContainText("Your policy is Strict.");

    await go(page, `/receipts/${open}`);
    await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");
    await go(page, `/receipts/${signed}`);
    await expect(page.locator('[data-field="risk_tier"]')).toContainText("Medium");
    await go(page, "/policy");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your policy is Strict.");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the chooser in Setup passes axe in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await setUpDesk();
      await go(page, "/setup");
      await page.getByRole("radio", { name: "Light" }).check({ force: true });
      const Axe = await AxeBuilder();
      const results = await new Axe({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    });
  }
});

test.describe("item 3: work can be finished", () => {
  // Signed with a source and a check behind it, so the plain yes these tests look for is earned.
  const signable = (title = "Quarterly memo") => makeReceipt({ title, made_by: { name: "Mo Test" }, team: "Finance", sources: [{ title: "Notes from the call", checked: true, checked_by: "Mo Test", private: false }], checks: [{ name: "Read through", result: "passed", by: "Mo Test" }] });
  const finishIt = (id: string) => post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next: { finished: true } });

  test("a stamp with neither choice picked is refused on the screen, and focus goes to the choice", async ({ page }) => {
    await setUpDesk();
    const id = await signable();
    await go(page, `/receipts/${id}`);
    await expect(page.getByRole("radio", { name: "Something happens next" })).not.toBeChecked();
    await expect(page.getByRole("radio", { name: /^Nothing next/ })).not.toBeChecked();
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.locator("#next-choice-error")).toHaveText("Choose one: say what happens next, or mark this as finished. Nothing was signed.");
    await expect(page.getByRole("radio", { name: "Something happens next" })).toBeFocused();
    await expect(page.getByTestId("seal")).toHaveCount(0);
  });

  test("the server refuses a stamp that doesn't choose, and won't take a half-made mark", async () => {
    await setUpDesk();
    const id = await signable();
    for (const next of [undefined, null, { finished: false }, {}, { action: "", owner: "Mo Test" }]) {
      const reply = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next });
      expect(reply.status).toBe(422);
    }
    const refused = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test" });
    expect(((await refused.json()) as { fields: Record<string, string> }).fields.next_choice).toBe("Choose one: say what happens next, or mark this as finished.");
  });

  test("finished can't be saved onto a receipt except by signing it", async () => {
    await setUpDesk();
    const reply = await post("/api/desk/receipts", { title: "Sneaky", kind: "internal_briefing", made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 1 }, next: { finished: true } });
    expect(reply.status).toBe(422);
  });

  test("finished goes inside the seal, and rechecks on the server and in the outside checker", async () => {
    await setUpDesk();
    const id = await signable();
    expect((await finishIt(id)).status).toBe(200);
    const proof = (await (await fetch(`${url}/verify/${id}/proof.json`)).json()) as { shown: Record<string, { value: unknown }>; field_hashes: Record<string, string>; rechecked: { ok: boolean } };
    expect(proof.shown.next.value).toEqual({ finished: true });
    expect(proof.field_hashes.next).toBeTruthy();
    expect(proof.rechecked.ok).toBe(true);
    expect(checkProof(proof)).toEqual([]);

    // Quietly turning it into a step afterward is a change like any other.
    const forged = structuredClone(proof);
    forged.shown.next.value = { action: "Do more", owner: "Mo Test" };
    expect(checkProof(forged).join(" ")).toContain("next doesn't match its hash");
  });

  test("it reads as finished on the rail, the spike, the list, the receipt, verify and plain language", async ({ page }) => {
    await setUpDesk();
    const id = await signable();
    await go(page, `/receipts/${id}`);
    await page.getByRole("radio", { name: /^Nothing next/ }).check();
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.locator(".rail-next")).toContainText("Nothing. This work is finished.");
    const row = page.locator('[data-field="next"]');
    await expect(row).toContainText("Finished");
    await expect(row).toContainText("Nothing happens next. Mo Test closed this when signing.");
    await expect(page.getByTestId("announcer")).toContainText("This work is finished. Nothing happens next.");

    await go(page, "/");
    await expect(page.locator(`[data-ticket="${id}"] .ticket-sub`)).toHaveText("Finance. Made by Mo Test. Finished.");
    await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
    await expect(page.locator(".line-sub").first()).toHaveText("Finance. Made by Mo Test. Finished.");

    await go(page, `/verify/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
    await expect(page.locator(".verify-facts")).toContainText("This work is finished. Nothing happens next.");
    await expect(row).toContainText("Nothing happens next. Mo Test closed this when signing.");
    await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
    await expect(page.locator(".verify-facts")).toContainText("This work is done. Nothing else needs to happen.");
  });

  test("a finished receipt never stalls, even with the clock moved a year on", async ({ page }) => {
    await setUpDesk();
    const id = await signable();
    expect((await finishIt(id)).status).toBe(200);
    const db = new DatabaseSync(join(server.folder, "desk.db"));
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('clock', ?)").run(JSON.stringify(new Date(Date.now() + 366 * 86400000).toISOString()));
    db.close();
    await go(page, `/receipts/${id}`);
    await expect(page.getByText(/Stalled for/)).toHaveCount(0);
    await go(page, "/");
    await expect(page.getByText(/stalled/i)).toHaveCount(0);
  });

  test("the whole of it works by keyboard, with the quiet stamp and its spoken line", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setUpDesk();
    const id = await signable();
    await go(page, `/receipts/${id}`);
    await page.getByRole("radio", { name: "Something happens next" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: /^Nothing next/ })).toBeChecked();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("announcer")).toContainText("Stamped. Approved by Mo Test");
    await expect(page.getByRole("heading", { name: "Stamped by Mo Test" })).toBeFocused();
  });

  test("something next with no date says so, everywhere it's shown", async ({ page }) => {
    await setUpDesk();
    const id = await signable();
    await go(page, `/receipts/${id}`);
    await page.getByRole("radio", { name: "Something happens next" }).check();
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.locator("#next-action-error")).toHaveText("Write what happens next, so someone can act on it.");
    await page.getByLabel("What happens", { exact: true }).fill("Tell the buying team");
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.locator(".rail-next")).toContainText("Mo Test owns this. No date set.");
    await expect(page.locator('[data-field="next"]')).toContainText("Mo Test owns this. No date set.");
    await expect(page.getByTestId("announcer")).toContainText("Mo Test owns this, with no date set.");
    await go(page, `/verify/${id}`);
    await expect(page.locator('[data-field="next"]')).toContainText("Mo Test owns this. No date set.");
  });

  test("a date that isn't one gets a message that says what to do", async () => {
    await setUpDesk();
    const id = await signable();
    const reply = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next: { action: "x", owner: "Mo Test", by: "soon" } });
    expect(((await reply.json()) as { fields: Record<string, string> }).fields.next_by).toBe("That isn't a date. Pick one, or leave it blank.");
  });

  test("work that needs no signature says what it is, instead of naming an approver who doesn't exist", async ({ page }) => {
    await setUpDesk();
    await post("/api/desk/policy", { policy: "light" });
    const id = await makeReceipt({ made_by: { name: "Mo Test" } });
    await go(page, `/receipts/${id}`);
    const row = page.locator('[data-field="next"]');
    await expect(row).toContainText("Recorded");
    await expect(row).toContainText("Nothing next. The Light policy doesn't ask for a signature on this.");
    await expect(row).not.toContainText("approver");
    await expect(page.getByRole("complementary").getByRole("heading", { name: "Recorded" })).toBeVisible();
    await go(page, "/receipts/new");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
    await expect(page.locator('[data-field="next"]')).toContainText("Nothing next. The Light policy doesn't ask for a signature on this.");
  });

  test("work withdrawn before signing says nothing's next", async ({ page }) => {
    await setUpDesk();
    const id = await signable();
    await post(`/api/desk/receipts/${id}/withdraw`, { reason: "Wrong kind", by: "Mo Test" });
    await go(page, `/verify/${id}`);
    await expect(page.locator('[data-field="next"]')).toContainText("Nothing. This work was withdrawn.");
  });

  test("with withdrawn work in the week, Home doesn't say every receipt is stamped", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ title: "Draft that went nowhere" });
    await post(`/api/desk/receipts/${id}/withdraw`, { reason: "Started by mistake", by: "Mo Test" });
    await go(page, "/");
    await expect(page.getByTestId("verdict-detail")).toHaveText("Nothing is waiting for your stamp.");
    // The empty rail says the same. It used to say every receipt was stamped.
    await expect(page.locator(".ticket-rail .rail-empty")).toHaveText("Nothing hangs here. Nothing is waiting for a stamp.");
  });

  test("work that went out unsigned still counts once it's withdrawn, and stays in sight on Home for the week", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ title: "Draft that went nowhere", delivered_to: "A client" });
    await go(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. One unsigned piece of work went out.");
    await post(`/api/desk/receipts/${id}/withdraw`, { reason: "Sent by mistake", by: "Mo Test" });
    await go(page, "/");
    // It did go out, so the answer is still no. The answer says it was withdrawn, and it hasn't vanished.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. One unsigned piece of work went out. It was withdrawn afterwards.");
    // The No is a record now, not a to-do, and the line under it says so.
    await expect(page.getByTestId("verdict-detail")).toHaveText("Nothing is waiting for your stamp, and nothing more needs doing: what went out was withdrawn. The answer stays no for this week, because it did go out. Next week starts fresh.");
    // With other work waiting, the line says what waits, and still says the No stays for the week.
    const keeps = await signable();
    await go(page, "/");
    await expect(page.getByTestId("verdict-detail")).toHaveText("One receipt waits for your stamp. The answer stays no for this week, because it did go out. Next week starts fresh.");
    // A second piece that went out and is still open: the answer counts both and says which way one went.
    await makeReceipt({ title: "Second thing sent early", delivered_to: "A client" });
    await go(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. Two unsigned pieces of work went out. One was withdrawn afterwards.");
    await expect(page.getByTestId("dropped-line")).toHaveText("One receipt was withdrawn before anyone signed it.");
    const list = page.getByTestId("dropped-list");
    await expect(list.getByRole("heading", { name: "Withdrawn before signing" })).toBeVisible();
    await expect(list).toContainText("Draft that went nowhere");
    await expect(list).toContainText(/Mo Test withdrew this on \w{3} \d+, \d{4}\. Nobody had signed it\./);
    await expect(page.locator(".zreport")).toContainText("Withdrawn before signing");
    // It isn't hung with the open work.
    await expect(page.locator(`[data-ticket="${id}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-ticket="${keeps}"]`)).toHaveCount(1);
    // The list view says the same.
    await page.locator("[data-view-toggle]").check();
    await expect(page.getByTestId("dropped-list")).toContainText("Draft that went nowhere");
    await list.getByRole("link", { name: "Draft that went nowhere" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Draft that went nowhere");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the choice and the finished receipt pass axe in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await setUpDesk();
      const id = await signable();
      const Axe = (await import("@axe-core/playwright")).default;
      const scan = async () => expect((await new Axe({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
      await go(page, `/receipts/${id}`);
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.locator("#next-choice-error")).toBeVisible();
      await scan();
      await page.getByRole("radio", { name: "Something happens next" }).check();
      await scan();
      await page.getByRole("radio", { name: /^Nothing next/ }).check();
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.locator(".closed-note")).toBeVisible();
      await page.waitForTimeout(1200);
      await scan();
    });
  }
});

test.describe("item 2: fill in what you know, everywhere", () => {
  const costRow = (page: Page) => page.locator('[data-field="cost"]');
  const save = (page: Page) => page.getByRole("button", { name: "Save this receipt" }).click();
  const start = async (page: Page) => {
    await setUpDesk();
    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Quarterly memo");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
  };

  test("one hour and nothing else saves, and never reads as dollars", async ({ page }) => {
    await start(page);
    await page.getByLabel("People's hours").fill("1");
    await save(page);
    await expect(page).toHaveURL(/saved=1/);
    await expect(costRow(page)).toContainText("Nobody recorded the dollars.");
    await expect(costRow(page)).toContainText("1 hour of people's time. People's hours aren't in the dollars. Not recorded: tokens and tool fees.");
    await expect(costRow(page)).not.toContainText("$");
    await expect(page.locator('[data-field="made_with"]')).toContainText("Nobody recorded which tool made this.");
  });

  for (const [label, typed, shows] of [
    ["Total, in dollars", "40", "$40"],
    ["Tokens, if you track them", "62,000", "62,000 tokens."],
    ["Tool fees, if you track them", "9.50", "$9.50 in tool fees."],
    ["People's hours", "2.5", "2.5 hours of people's time."],
  ] as const) {
    test(`${label} saves alone`, async ({ page }) => {
      await start(page);
      await page.getByLabel(label).fill(typed);
      await save(page);
      await expect(page).toHaveURL(/saved=1/);
      await expect(costRow(page)).toContainText(shows);
    });
  }

  test("each part saves alone through the server too, and nothing at all is a gap", async () => {
    await setUpDesk();
    for (const cost of [{ total_usd: 40 }, { tokens: 5 }, { tool_fees_usd: 1 }, { hours: 1 }, { total_usd: 0 }]) {
      await makeReceipt({ cost });
    }
    for (const cost of [undefined, null, {}, { private: true }]) {
      const id = await makeReceipt({ cost });
      const page = await (await fetch(`${url}/verify/${id}`)).text();
      expect(page).toContain("Nobody recorded what this cost.");
    }
  });

  test("a typed 0 stays a real $0, and blank never does", async ({ page }) => {
    await start(page);
    await page.getByLabel("Total, in dollars").fill("0");
    await save(page);
    await expect(costRow(page)).toContainText("$0");
    await expect(costRow(page)).not.toContainText("Missing");

    await go(page, "/receipts/new");
    await page.locator("#d-title").fill("Blank memo");
    await page.getByLabel("Kind of work").selectOption("internal_briefing");
    await save(page);
    await expect(page).toHaveURL(/saved=1/);
    await expect(costRow(page)).toContainText("Nobody recorded what this cost.");
    await expect(costRow(page)).not.toContainText("$0");
  });

  for (const [label, field, message] of [
    ["Total, in dollars", "#d-cost-error", "Enter the total as a number, like 40 or 12.50, or leave it blank."],
    ["Tokens, if you track them", "#d-tokens-error", "Enter tokens as a whole number, like 62000, or leave it blank."],
    ["Tool fees, if you track them", "#d-fees-error", "Enter tool fees as a number, like 9.50, or leave it blank."],
    ["People's hours", "#d-hours-error", "Enter hours as a number, like 1 or 2.5, or leave it blank."],
  ] as const) {
    test(`bad text in ${label} gets its own message, in the summary and at the box`, async ({ page }) => {
      await start(page);
      await page.getByLabel(label).fill("an hour");
      await save(page);
      await expect(page.locator(field)).toHaveText(message);
      await expect(page.getByLabel(label)).toBeFocused();
      await expect(page.getByTestId("form-error")).toContainText("One thing needs another look. Nothing was saved.");
      await expect(page.getByTestId("form-error").getByRole("link", { name: message })).toBeVisible();
    });
  }

  test("half a token isn't a token", async () => {
    await setUpDesk();
    const reply = await post("/api/desk/receipts", { title: "x", kind: "internal_briefing", cost: { tokens: 1.5 } });
    expect(((await reply.json()) as { fields: Record<string, string> }).fields.cost_tokens).toContain("whole number");
  });

  test("rough numbers say so, on the receipt and on the verify page", async ({ page }) => {
    await start(page);
    await page.getByLabel("Total, in dollars").fill("40");
    await page.getByLabel("People's hours").fill("1");
    await page.getByRole("switch", { name: /These are rough numbers/ }).check({ force: true });
    await save(page);
    await expect(costRow(page)).toContainText("About $40");
    await expect(costRow(page)).toContainText("About 1 hour of people's time.");
    const id = /\/receipts\/(r-[a-z2-7]+)/.exec(page.url())![1];
    await go(page, `/verify/${id}`);
    await expect(costRow(page)).toContainText("About $40");
  });

  test("the tape: blank dollars are unknown, hours still count, fees never become the total, and rough numbers are counted", async ({ page }) => {
    await setUpDesk();
    const sign = async (id: string) => post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next: { finished: true } });
    const outcome = { type: "deliverable", summary: "Done", private: false };
    const base = { made_by: { name: "Mo Test" }, outcome };
    await sign(await makeReceipt({ ...base, title: "Hours only", cost: { hours: 3 } }));
    await sign(await makeReceipt({ ...base, title: "Fees only", cost: { tool_fees_usd: 9 } }));
    await sign(await makeReceipt({ ...base, title: "Rough", cost: { total_usd: 10, rough: true } }));
    await sign(await makeReceipt({ ...base, title: "Exact", cost: { total_usd: 20 } }));
    await go(page, "/costs");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("$15 for each thing it produced.");
    await expect(page.getByTestId("cost-detail")).toContainText("$30 bought 2 signed outcomes.");
    const unknown = page.locator('[data-note="unknown"]');
    await expect(unknown).toContainText("Hours only");
    await expect(unknown).toContainText("Fees only");
    await expect(page.locator('[data-note="hours"]')).toContainText("3 hours on signed work.");
    await expect(page.getByTestId("rough-note")).toHaveText("1 of the 2 is a rough number.");
  });

  test("a blank total raises no spend alert, and a private partial cost stays off the verify page and its HTML", async ({ page }) => {
    await setUpDesk();
    const blank = await makeReceipt({ title: "Blank dollars", cost: { hours: 7 } });
    const hidden = await makeReceipt({ title: "Hidden hours", cost: { hours: 7777, private: true } });
    await go(page, `/receipts/${blank}`);
    await expect(page.getByText("Over budget")).toHaveCount(0);
    await go(page, "/");
    await expect(page.getByText(/over budget|over its/i)).toHaveCount(0);
    const html = await (await fetch(`${url}/verify/${hidden}`)).text();
    expect(html).not.toContain("7777");
    await go(page, `/verify/${hidden}`);
    await expect(page.locator('[data-field="cost"]')).toContainText("Hidden by Acme Foods.");
  });

  test("an outcome can be a type alone or a sentence alone", async ({ page }) => {
    await setUpDesk();
    const typeOnly = await makeReceipt({ outcome: { type: "decision" } });
    const sentenceOnly = await makeReceipt({ outcome: { summary: "We chose the second vendor." } });
    const neither = await makeReceipt({ outcome: {} });
    const bad = await post("/api/desk/receipts", { title: "x", kind: "internal_briefing", outcome: { type: "vibes" } });
    expect(((await bad.json()) as { fields: Record<string, string> }).fields.outcome).toBe("Pick a number, a decision or a deliverable, or leave it blank.");
    await go(page, `/receipts/${typeOnly}`);
    await expect(page.locator('[data-field="outcome"]')).toContainText("A decision");
    await go(page, `/receipts/${sentenceOnly}`);
    await expect(page.locator('[data-field="outcome"]')).toContainText("We chose the second vendor.");
    await go(page, `/receipts/${neither}`);
    await expect(page.locator('[data-field="outcome"]')).toContainText("Not known yet.");
  });

  test("an outcome with no type lands on the tape under its own name", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ made_by: { name: "Mo Test" }, outcome: { summary: "Worked" } });
    await post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next: { finished: true } });
    await go(page, "/costs");
    await expect(page.locator('[data-group="No type named"]')).toBeVisible();
  });

  test("what a tool was used for is kept even with no tool named", async ({ page }) => {
    await start(page);
    await page.getByLabel("Used for").fill("Drafting the summary");
    await save(page);
    await expect(page.locator('[data-field="made_with"]')).toContainText("Tool not named");
    await expect(page.locator('[data-field="made_with"]')).toContainText("Drafting the summary");
  });

  test("leaving out the maker can't dodge a second person", async ({ page }) => {
    await setUpDesk();
    await post("/api/desk/setup", { person: { name: "Ana Ruiz", role: "Analyst", can_sign: false } });
    const id = await makeReceipt({ kind: "vendor_review" });
    const dodge = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ana Ruiz", next: { finished: true } });
    expect(dodge.status).toBe(422);
    expect(((await dodge.json()) as { fields: Record<string, string> }).fields.approver).toBe("Nobody recorded who made this, so a named approver has to sign it.");
    expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Cole", next: { finished: true } })).status).toBe(200);
  });

  test("the form says Not recorded for the maker, and tells you who has to sign", async ({ page }) => {
    await start(page);
    await page.getByLabel("Made by").selectOption("");
    await expect(page.locator("aside.rail")).toContainText("Nobody recorded who made this, so a named approver has to sign it.");
    await save(page);
    await expect(page).toHaveURL(/saved=1/);
    await expect(page.locator('[data-field="work"] .field-note')).toHaveCount(0);
  });

  test("blocked work needs an owner, but a blank fix uses what's stopping the stamp, and the date is optional", async ({ page }) => {
    await start(page);
    await page.getByLabel("What was checked").fill("Totals tie out");
    await page.getByLabel("Result").selectOption("failed");
    await save(page);
    await expect(page).toHaveURL(/saved=1/);
    await expect(page.locator("aside.rail")).toContainText("Failed check: Totals tie out.");
    await expect(page.locator("aside.rail")).toContainText("Mo Test owns this. No date set.");

    const refused = await post("/api/desk/receipts", { title: "x", kind: "internal_briefing", checks: [{ name: "y", result: "failed", by: "Mo Test" }] });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { fields: Record<string, string> }).fields.next_owner).toBe("Pick who owns the fix.");
  });

  test("policy still blocks what it should: blank sources don't get high-risk work past it", async ({ page }) => {
    await setUpDesk();
    const id = await makeReceipt({ kind: "financial_forecast", next: { action: "", owner: "Mo Test" } });
    await go(page, `/receipts/${id}`);
    await expect(page.getByRole("button", { name: "Approve and stamp" })).toHaveCount(0);
    await expect(page.locator(".rail-stops")).toContainText("Nobody recorded the sources, and this work needs them checked.");
  });

  test("title and kind are still required, and say why", async () => {
    await setUpDesk();
    const reply = await post("/api/desk/receipts", {});
    const { fields } = (await reply.json()) as { fields: Record<string, string> };
    expect(Object.keys(fields).sort()).toEqual(["kind", "title"]);
  });

  test.describe("Not sure yet", () => {
    test("it always counts as high risk, on the form and on the receipt", async ({ page }) => {
      await setUpDesk();
      await go(page, "/receipts/new");
      await page.locator("#d-title").fill("Mystery work");
      await page.getByLabel("Kind of work").selectOption("not_sure");
      await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");
      await expect(page.getByTestId("tier-note")).toContainText("Nobody has said what kind of work this is yet, so it counts as high risk.");
      await page.getByRole("button", { name: "Save this receipt" }).click();
      await expect(page).toHaveURL(/saved=1/);
      await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");
    });

    for (const policy of ["light", "standard", "strict"]) {
      test(`it's high risk under ${policy}, and needs a named approver`, async () => {
        await setUpDesk();
        await post("/api/desk/setup", { person: { name: "Ana Ruiz", role: "Analyst", can_sign: false } });
        await post("/api/desk/policy", { policy });
        const id = await makeReceipt({ kind: "not_sure", made_by: { name: "Ana Ruiz" }, sources: [{ title: "Ledger", checked: true, checked_by: "Mo Test", private: false }] });
        const refused = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ana Ruiz", next: { finished: true } });
        expect(refused.status).toBe(422);
        const signed = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Cole", next: { finished: true } });
        expect(signed.status).toBe(200);
        expect(((await signed.json()) as { receipt: { risk_tier: { level: string } } }).receipt.risk_tier.level).toBe("high");
      });
    }

    const edit = (id: string, version: number, kind: string) => post(`/api/desk/receipts/${id}`, { version, draft: { title: "Mystery work", kind, made_with: [], sources: [{ title: "Ledger", checked: true, checked_by: "Mo Test", private: false }], checks: [], cost: {} } });

    test("the first real kind may lower it, and after that your rule holds", async () => {
      await setUpDesk();
      const id = await makeReceipt({ kind: "not_sure", sources: [{ title: "Ledger", checked: true, checked_by: "Mo Test", private: false }] });
      const first = await edit(id, 1, "internal_briefing");
      expect(first.status).toBe(200);
      const raised = await edit(id, 2, "financial_forecast");
      expect(raised.status).toBe(200);
      const lowered = await edit(id, 3, "internal_briefing");
      expect(lowered.status).toBe(422);
      expect(((await lowered.json()) as { fields: Record<string, string> }).fields.kind).toContain("can't lower");
    });

    test("it can't be used to get around the rule by going back to it", async () => {
      await setUpDesk();
      const id = await makeReceipt({ kind: "financial_forecast", next: { action: "", owner: "Mo Test" } });
      const back = await edit(id, 1, "not_sure");
      expect(back.status).toBe(422);
      expect(((await back.json()) as { fields: Record<string, string> }).fields.kind).toContain("can't go back to Not sure yet");
    });

    test("once a receipt has a real kind, the form stops offering it", async ({ page }) => {
      await setUpDesk();
      const id = await makeReceipt();
      await go(page, `/receipts/${id}/edit`);
      await expect(page.getByLabel("Kind of work").locator('option[value="not_sure"]')).toHaveCount(0);
    });
  });

  test.describe("every message has somewhere to go", () => {
    // Every field the engine can refuse a draft over, read from the engine itself, so a new one can't slip past this.
    const source = readFileSync("src/engine/desk.ts", "utf8");
    const drafting = source.slice(source.indexOf("function withWorkOnDesk"), source.indexOf("// ---- Signing ----"));
    const found = new Set<string>();
    for (const match of drafting.matchAll(/errors\.([a-z_]+) =/g)) found.add(match[1]);
    for (const match of drafting.matchAll(/field(?::| =) "([a-z_]+)"/g)) found.add(match[1]);
    for (const match of drafting.matchAll(/new Refused\(\d+, (?:"[^"\n]*"|[\w.]+), \{ ([a-z_]+):/g)) found.add(match[1]);
    // Refused by the server to anyone who isn't using the form. The form never sends them.
    // What a receipt replaces has no box of its own: the page only offers it for withdrawn work, and a refusal over it shows in the summary.
    for (const notFromForm of ["reason", "by", "name", "new_name", "time_zone", "replaces"]) found.delete(notFromForm);
    // A go or no-go has its own short form, with its own boxes for these. Its refusals are tested in decision.spec.ts.
    for (const onTheDecisionForm of ["decides", "decision", "read_report", "made_by"]) found.delete(onTheDecisionForm);

    test("the scan found the fields it should", () => {
      for (const expected of ["title", "kind", "output_url", "work", "made_with", "sources", "checks", "cost_total", "cost_tokens", "cost_fees", "cost_hours", "outcome", "next_action", "next_owner", "next_by"]) expect([...found]).toContain(expected);
    });

    for (const field of found) {
      test(`a refusal over ${field} shows, links to its field and moves focus`, async ({ page }) => {
        await setUpDesk();
        await go(page, "/receipts/new");
        // Blocked work, so the fix fields are on the screen too.
        await page.locator("#d-title").fill("Blocked memo");
        await page.getByLabel("Kind of work").selectOption("internal_briefing");
        await page.getByLabel("What was checked").fill("Totals tie out");
        await page.getByLabel("Result").selectOption("failed");
        const message = `The server's words about ${field}.`;
        await page.route("**/api/desk/receipts", (route) => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "A few things need another look.", fields: { [field]: message } }) }));
        await page.getByRole("button", { name: "Save this receipt" }).click();
        const link = page.getByTestId("form-error").getByRole("link", { name: message });
        await expect(link).toBeVisible();
        const target = await link.getAttribute("href");
        await expect(page.locator(target!)).toBeVisible();
        await page.locator(target!).blur();
        await link.click();
        await expect(page.locator(target!)).toBeFocused();
      });
    }
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the form with errors, and a partial cost, pass axe in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await start(page);
      const Axe = (await import("@axe-core/playwright")).default;
      const scan = async () => expect((await new Axe({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
      await page.getByLabel("People's hours").fill("an hour");
      await save(page);
      await expect(page.getByTestId("form-error")).toBeVisible();
      await scan();
      await page.getByLabel("People's hours").fill("1");
      await save(page);
      await expect(page).toHaveURL(/saved=1/);
      await page.waitForTimeout(1200);
      await scan();
    });
  }
});

test.describe("item 6: signed work can be withdrawn", () => {
  const REASON = "The wholesale prices were last year's.";
  const signed = async (over: Record<string, unknown> = {}) => {
    await setUpDesk();
    const id = await makeReceipt({ title: "Wholesale proposal", kind: "client_deliverable", made_by: { name: "Mo Test" }, team: "Sales", sources: [{ title: "Price list", checked: true, checked_by: "Mo Test", private: false }], checks: [{ name: "Prices match the list", result: "passed", by: "Mo Test" }], cost: { total_usd: 14.2, hours: 2 }, outcome: { type: "deliverable", summary: "Sent", private: false }, ...over });
    const reply = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Sam Cole", next: { action: "Walk them through it", owner: "Mo Test", by: "2030-01-15" } });
    expect(reply.status).toBe(200);
    const { receipt } = (await reply.json()) as { receipt: { stamp: { digest: string } } };
    return { id, digest: receipt.stamp.digest };
  };
  const withdraw = (id: string, over: Record<string, unknown> = {}) => post(`/api/desk/receipts/${id}/withdraw`, { reason: REASON, by: "Mo Test", ...over });
  const proofOf = async (id: string) => (await (await fetch(`${url}/verify/${id}/proof.json`)).json()) as any;
  const verdict = (page: Page) => page.getByRole("heading", { level: 1 });
  const dbFile = () => join(server.folder, "desk.db");
  const stored = (id: string) => {
    const db = new DatabaseSync(dbFile(), { readOnly: true });
    const row = db.prepare("SELECT doc, version, state FROM receipts WHERE id = ?").get(id);
    const salts = db.prepare("SELECT path, salt FROM stamp_salts WHERE receipt_id = ? AND path NOT LIKE 'addenda/%' ORDER BY path").all(id);
    db.close();
    return JSON.stringify({ row, salts });
  };

  test("what was signed stays byte for byte the same, and the fingerprint doesn't move", async () => {
    const { id, digest } = await signed();
    const before = stored(id);
    const proofBefore = await proofOf(id);
    expect((await withdraw(id)).status).toBe(200);
    expect(stored(id)).toBe(before);
    const proof = await proofOf(id);
    expect(proof.fingerprint).toBe(digest);
    expect(proof.field_hashes).toEqual(proofBefore.field_hashes);
    expect(proof.signed).toBe(true);
    expect(proof.rechecked.ok).toBe(true);
  });

  test("a link sent before it was withdrawn flips to No, with or without JavaScript", async ({ page, browser }) => {
    const { id, digest } = await signed();
    await go(page, `/verify/${id}?fp=${digest}`);
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    await withdraw(id);

    for (const path of [`/verify/${id}?fp=${digest}`, `/verify/${id}`]) {
      await go(page, path);
      await expect(verdict(page)).toHaveText("No. This work was withdrawn.");
      await expect(page.locator(".verify-note")).toHaveText("You don't need an account to check this.");
      const facts = page.locator(".verify-facts");
      await expect(facts).toContainText("Mo Test withdrew it on");
      await expect(facts).toContainText("after Sam Cole signed it on");
      await expect(facts).toContainText(`Their reason: ${REASON}`);
      await expect(facts).toContainText("What was signed is still below, unchanged, so you can see what you were sent.");
      await expect(facts).toContainText("Inkfast records the name chosen at the desk.");
      await expect(page.getByTestId("seal")).toHaveCount(0);
      await expect(page.getByTestId("hold")).toHaveCount(0);
      await expect(page.getByTestId("watermark")).toHaveCount(0);
      await expect(page.getByTestId("seal-cancelled")).toBeVisible();
      await expect(page.getByRole("img", { name: /Stamp cancelled\. Sam Cole signed this on .*, and it was withdrawn on/ })).toBeVisible();
      const row = page.locator('[data-field="stamp"]');
      await expect(row).toContainText("Withdrawn after signing");
      await expect(row).toContainText(digest.slice(0, 8));
      await expect(page.locator('[data-field="next"]')).toContainText("It's no longer in force, because the work was withdrawn.");
      await expect(page.locator('[data-field="approved_by"]')).toContainText("Withdrawn later.");
    }

    const noScript = await browser.newContext({ javaScriptEnabled: false });
    const plainPage = await noScript.newPage();
    await plainPage.goto(`${url}/verify/${id}?fp=${digest}`);
    await expect(plainPage.getByRole("heading", { level: 1 })).toHaveText("No. This work was withdrawn.");
    await noScript.close();
  });

  test("plain language says it too", async ({ page }) => {
    const { id } = await signed();
    await withdraw(id);
    await go(page, `/verify/${id}`);
    await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
    await expect(verdict(page)).toHaveText("No. This work was taken back.");
    await expect(page.locator(".verify-note")).toHaveText("You do not need an account to read this.");
    await expect(page.locator(".verify-facts")).toContainText("Sam Cole had signed it first.");
    await expect(page.locator(".verify-facts")).toContainText("What was signed is still below. It has not been changed.");
  });

  test("the wrong fingerprint and a tampered record still get their own No", async ({ page }) => {
    const { id } = await signed();
    await withdraw(id);
    await go(page, `/verify/${id}?fp=${"ab".repeat(32)}`);
    await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");

    const db = new DatabaseSync(dbFile());
    db.exec("DROP TRIGGER IF EXISTS addenda_never_change");
    const row = db.prepare("SELECT position, doc FROM addenda WHERE receipt_id = ?").get(id) as { position: number; doc: string };
    db.prepare("UPDATE addenda SET doc = ? WHERE receipt_id = ? AND position = ?").run(row.doc.replace("last year", "next year"), id, row.position);
    db.close();
    await go(page, `/verify/${id}`);
    await expect(verdict(page)).toHaveText("No. This receipt changed after it was signed.");
  });

  test("the proof carries it, and the outside checker says No and exits with a failure", async () => {
    const { id, digest } = await signed();
    await withdraw(id);
    const proof = await proofOf(id);
    expect(proof.withdrawn.reason).toBe(REASON);
    expect(proof.withdrawn.by).toBe("Mo Test");
    const record = proof.addenda.at(-1);
    expect(record.field).toBe("withdrawal");
    expect(record.salt).toMatch(/^[0-9a-f]+$/);
    expect(checkProof(proof)).toEqual([]);
    expect(checkProof(proof, digest)).toEqual([]);

    let out = "";
    let code = 0;
    try {
      out = execFileSync(process.execPath, ["scripts/check-proof.mjs", `${url}/verify/${id}/proof.json`], { encoding: "utf8" });
    } catch (error) {
      const failed = error as { status: number; stdout: string };
      code = failed.status;
      out = failed.stdout;
    }
    expect(code).toBe(1);
    expect(out).toContain("No. This work was withdrawn by Mo Test on");
    expect(out).toContain(`Their reason: ${REASON}`);
    expect(out).toContain(`What was signed hasn't changed. Every field shown still matches fingerprint ${digest}.`);
  });

  test("the outside checker catches every forged withdrawal", async () => {
    const { id } = await signed();
    await withdraw(id);
    const proof = await proofOf(id);
    const clone = () => structuredClone(proof);

    const noBlock = clone();
    delete noBlock.withdrawn;
    expect(checkProof(noBlock).join(" ")).toContain("doesn't report it");

    const noRecord = clone();
    noRecord.addenda = noRecord.addenda.filter((a: { field: string }) => a.field !== "withdrawal");
    expect(checkProof(noRecord).join(" ")).toContain("no record of that on the chain");

    const changedReason = clone();
    changedReason.withdrawn.reason = "A kinder reason.";
    expect(checkProof(changedReason).join(" ")).toContain("doesn't match the record");

    const changedRecord = clone();
    changedRecord.addenda.at(-1).value.reason = "A kinder reason.";
    expect(checkProof(changedRecord).join(" ")).toContain("doesn't chain onto the seal");

    const editedName = clone();
    editedName.withdrawn.by = "Someone Else";
    expect(checkProof(editedName).join(" ")).toContain("doesn't match the record");

    const editedRecordName = clone();
    editedRecordName.addenda.at(-1).by = "Someone Else";
    expect(checkProof(editedRecordName).length).toBeGreaterThan(0);
  });

  test("a block on a receipt nobody withdrew is caught too", async () => {
    const { id } = await signed();
    const proof = await proofOf(id);
    proof.withdrawn = { reason: "Made up", by: "Mo Test", at: "2030-01-01T00:00:00Z" };
    expect(checkProof(proof).join(" ")).toContain("no record of that on the chain");
  });

  test("it happens once, it takes a reason and a name from the list, and nothing can follow it", async () => {
    const { id } = await signed();
    const noReason = await withdraw(id, { reason: "  " });
    expect(((await noReason.json()) as { fields: Record<string, string> }).fields.reason).toBe("Say why this is being withdrawn.");
    const stranger = await withdraw(id, { by: "Nobody Here" });
    expect(((await stranger.json()) as { fields: Record<string, string> }).fields.by).toBe("Pick who is withdrawing this from your list of people.");

    expect((await withdraw(id)).status).toBe(200);
    const twice = await withdraw(id);
    expect(twice.status).toBe(409);
    expect(((await twice.json()) as { error: string }).error).toContain("already withdrawn");
    const after = await post(`/api/desk/receipts/${id}/add`, { field: "cost", value: { tokens: 5 }, by: "Mo Test" });
    expect(after.status).toBe(409);
    expect(((await after.json()) as { error: string }).error).toContain("nothing more can be added");
  });

  test("private fields stay off the page, its HTML and the proof", async () => {
    const { id } = await signed({ cost: { total_usd: 777.77, hours: 2, private: true }, outcome: { type: "deliverable", summary: "SECRET-OUTCOME", private: true } });
    await withdraw(id);
    for (const body of [await (await fetch(`${url}/verify/${id}`)).text(), await (await fetch(`${url}/verify/${id}/proof.json`)).text()]) {
      expect(body).not.toContain("777.77");
      expect(body).not.toContain("SECRET-OUTCOME");
      expect(body).toContain(REASON);
    }
  });

  test("the form warns first, works by keyboard, and says what happens next and who owns it", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { id } = await signed({ delivered_to: "Alder Street Grocers" });
    await go(page, `/receipts/${id}`);
    await page.getByRole("button", { name: "Withdraw it" }).focus();
    await page.keyboard.press("Enter");
    const why = page.getByLabel("Why is this being withdrawn?");
    await expect(why).toBeFocused();
    await expect(page.locator("aside.rail")).toContainText("Anyone with the link can read this.");
    await expect(page.locator("aside.rail")).toContainText("Everyone with the link will see No, including links you've already sent. What was signed stays on record. This can't be undone.");

    await page.getByRole("button", { name: "Keep it" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Withdraw it" })).toBeFocused();

    await page.keyboard.press("Enter");
    await page.keyboard.type(REASON);
    await page.getByRole("button", { name: "Withdraw this signed receipt" }).focus();
    await page.keyboard.press("Enter");
    const heading = page.getByRole("heading", { name: "Withdrawn after signing" }).first();
    await expect(heading).toBeFocused();
    await expect(page.getByTestId("announcer")).toHaveText("Withdrawn. Every link to this receipt now says No. What was signed stays on record.");
    const rail = page.locator("aside.rail");
    await expect(rail).toContainText(`Their reason: ${REASON}`);
    await expect(rail).toContainText("Sam Cole signed it on");
    await expect(rail).toContainText("That stays on record.");
    await expect(rail).toContainText("Tell Alder Street Grocers.");
    await expect(rail).toContainText("Mo Test owns that. The verify link already says No.");
    // What comes after withdrawn work is its replacement, linked to it.
    await expect(page.getByRole("link", { name: "Make its replacement" })).toBeVisible();
    await expect(page.getByTestId("seal")).toHaveCount(0);
    await expect(page.getByTestId("seal-cancelled")).toBeVisible();
  });

  test("the stamp's color stays with stamps that still count", async ({ page }) => {
    const { id } = await signed();
    await withdraw(id);
    await go(page, `/receipts/${id}`);
    const cancelled = page.getByTestId("seal-cancelled");
    const looks = await cancelled.evaluate((seal) => {
      const root = getComputedStyle(document.documentElement);
      const probe = document.createElement("span");
      seal.parentElement!.append(probe);
      const ink = (name: string) => {
        probe.style.color = root.getPropertyValue(name);
        return getComputedStyle(probe).color;
      };
      const found = { seal: getComputedStyle(seal).color, stamp: ink("--stamp"), muted: ink("--muted"), halo: getComputedStyle(seal.querySelector(".seal__halo")!).display };
      probe.remove();
      return found;
    });
    expect(looks.seal).toBe(looks.muted);
    expect(looks.seal).not.toBe(looks.stamp);
    expect(looks.halo).toBe("none");
  });

  test("with nobody named, it says tell whoever has the link", async ({ page }) => {
    const { id } = await signed();
    await withdraw(id);
    await go(page, `/receipts/${id}`);
    await expect(page.locator("aside.rail")).toContainText("Tell whoever has the link.");
  });

  test("it comes off the spike and the signed outcomes, and stays in sight", async ({ page }) => {
    const { id } = await signed();
    await go(page, "/");
    await expect(page.locator(`[data-ticket="${id}"]`)).toBeVisible();
    await go(page, "/costs");
    await expect(page.getByTestId("cost-detail")).toContainText("$14.20 bought 1 signed outcome.");

    await withdraw(id);
    await go(page, "/");
    await expect(page.locator(`[data-ticket="${id}"]`)).toHaveCount(0);
    await expect(page.getByTestId("withdrawn-line")).toHaveText("One signed receipt was withdrawn.");
    const list = page.getByTestId("withdrawn-list");
    await expect(list).toContainText("Wholesale proposal");
    await expect(list).toContainText("Mo Test withdrew this on");
    await expect(page.getByRole("link", { name: "Wholesale proposal" })).toHaveAttribute("href", `/receipts/${id}`);
    await expect(page.locator(".zreport")).toContainText("Withdrawn after signing");

    await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
    await expect(page.getByTestId("withdrawn-list")).toContainText("Wholesale proposal");

    await go(page, "/costs");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing to count yet.");
    const note = page.locator('[data-note="withdrawn"]');
    await expect(note).toContainText("Wholesale proposal");
    await expect(note).toContainText("$14.20");
    await expect(note).toContainText("Spent, and not counted as an outcome.");
  });

  test("the preview says no, with no live seal", async () => {
    const { id } = await signed();
    await withdraw(id);
    const html = await (await fetch(`${url}/verify/${id}`)).text();
    expect(html).toContain("No. This work was withdrawn after it was signed.");
    expect((await fetch(`${url}/verify/${id}/opengraph-image`)).status).toBe(200);
  });

  test("restoring an older backup warns first, and names the withdrawal it undid", async ({ page }) => {
    const { id } = await signed();
    expect((await post("/api/desk/backup", {})).status).toBe(200);
    await withdraw(id);
    await go(page, "/setup");
    await page.getByRole("button", { name: /^Restore the backup/ }).first().click();
    await expect(page.locator(".backup-confirm")).toContainText("a signed receipt withdrawn since then says Yes again until you withdraw it again");
    await page.getByRole("button", { name: "Restore this backup" }).click();
    await expect(page.getByTestId("setup-status")).toContainText("One withdrawal came undone: Wholesale proposal. Its link says Yes again until you withdraw it again.");
    await go(page, `/verify/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the form and the withdrawn receipt pass axe in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const { id } = await signed();
      const Axe = (await import("@axe-core/playwright")).default;
      const scan = async () => expect((await new Axe({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
      await go(page, `/receipts/${id}`);
      await page.waitForTimeout(1200);
      await page.getByRole("button", { name: "Withdraw it" }).click();
      await scan();
      await withdraw(id);
      await go(page, `/receipts/${id}`);
      await page.waitForTimeout(1200);
      await scan();
      await go(page, `/verify/${id}`);
      await page.waitForTimeout(1200);
      await scan();
      await go(page, "/");
      await scan();
      await go(page, "/costs");
      await scan();
    });
  }
});

test.describe("item 5: outcomes can be updated", () => {
  const signed = async (over: Record<string, unknown> = {}) => {
    await setUpDesk();
    const id = await makeReceipt({ title: "LinkedIn post", made_by: { name: "Mo Test" }, sources: [{ title: "Notes from the call", checked: true, checked_by: "Mo Test", private: false }], checks: [{ name: "Read through", result: "passed", by: "Mo Test" }], cost: { total_usd: 2, hours: 1 }, outcome: { type: "deliverable", summary: "Post published.", private: false }, ...over });
    const reply = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Mo Test", next: { finished: true } });
    expect(reply.status).toBe(200);
    return { id, digest: ((await reply.json()) as { receipt: { stamp: { digest: string } } }).receipt.stamp.digest };
  };
  const update = (id: string, text: string, extra: Record<string, unknown> = {}) => post(`/api/desk/receipts/${id}/add`, { field: "update", value: { text, ...extra }, by: "Mo Test" });
  const proofOf = async (id: string) => (await (await fetch(`${url}/verify/${id}/proof.json`)).json()) as any;
  const outcomeRow = (page: Page) => page.locator('[data-field="outcome"]');

  test("an update leaves the fingerprint and every signed field exactly as they were, and pinned links still say Yes", async ({ page }) => {
    const { id, digest } = await signed();
    const before = await proofOf(id);
    expect((await update(id, "It reached 18,000 people in the first week.")).status).toBe(200);
    expect((await update(id, "It got 412 replies and 3 meetings.")).status).toBe(200);
    const after = await proofOf(id);
    expect(after.fingerprint).toBe(digest);
    expect(after.field_hashes).toEqual(before.field_hashes);
    expect(after.shown).toEqual(before.shown);
    expect(after.rechecked.ok).toBe(true);
    expect(checkProof(after, digest)).toEqual([]);

    await go(page, `/verify/${id}?fp=${digest}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
    await expect(page.locator(".verify-facts")).toContainText("Updates marked added later came after the signature, so it doesn't cover them.");
    await expect(outcomeRow(page)).toContainText("Post published.");
    await expect(outcomeRow(page)).toContainText("It reached 18,000 people in the first week.");
    await expect(outcomeRow(page)).toContainText("It got 412 replies and 3 meetings.");
    await expect(outcomeRow(page)).toContainText("Added later by Mo Test,");
    await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
    await expect(page.locator(".verify-facts")).toContainText("Anything marked added later came after it was signed. The signature does not cover it.");
  });

  test("the server sets the date, so nobody can backdate one", async () => {
    const { id } = await signed();
    const reply = await post(`/api/desk/receipts/${id}/add`, { field: "update", value: { text: "Backdated" }, by: "Mo Test", at: "2001-01-01T00:00:00Z" });
    const { addendum } = (await reply.json()) as { addendum: { at: string } };
    expect(addendum.at.startsWith("2001")).toBe(false);
  });

  test("changing an update breaks the chain, and the page and the checker both say so", async ({ page }) => {
    const { id } = await signed();
    await update(id, "It reached 18,000 people.");
    const proof = await proofOf(id);
    proof.addenda[0].value.text = "It reached 18 million people.";
    expect(checkProof(proof).join(" ")).toContain("doesn't chain onto the seal");

    const db = new DatabaseSync(join(server.folder, "desk.db"));
    db.exec("DROP TRIGGER IF EXISTS addenda_never_change");
    const row = db.prepare("SELECT doc FROM addenda WHERE receipt_id = ? AND position = 0").get(id) as { doc: string };
    db.prepare("UPDATE addenda SET doc = ? WHERE receipt_id = ? AND position = 0").run(row.doc.replace("18,000", "18 million"), id);
    db.close();
    await go(page, `/verify/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. This receipt changed after it was signed.");
    await expect(page.locator(".verify-facts")).toContainText("something added later");
  });

  test("a private update's words never reach the verify page, its HTML or the proof, and it shows who added one", async ({ page }) => {
    const { id } = await signed();
    await update(id, "SECRET-UPDATE-WORDS", { private: true });
    for (const body of [await (await fetch(`${url}/verify/${id}`)).text(), await (await fetch(`${url}/verify/${id}/proof.json`)).text()]) expect(body).not.toContain("SECRET-UPDATE-WORDS");
    expect(checkProof(await proofOf(id))).toEqual([]);
    await go(page, `/verify/${id}`);
    await expect(outcomeRow(page)).toContainText("Hidden by Acme Foods.");
    await expect(outcomeRow(page)).toContainText("Added later by Mo Test,");
    await go(page, `/receipts/${id}`);
    await expect(outcomeRow(page)).toContainText("SECRET-UPDATE-WORDS");
    await expect(outcomeRow(page)).toContainText("Private: hidden on verify links.");
  });

  test("updates print, and they don't change cost per outcome", async ({ page }) => {
    const { id } = await signed();
    await go(page, "/costs");
    const before = await page.getByTestId("cost-detail").innerText();
    await update(id, "It reached 18,000 people.");
    await go(page, "/costs");
    await expect(page.getByTestId("cost-detail")).toHaveText(before);

    await go(page, `/receipts/${id}`);
    await page.emulateMedia({ media: "print" });
    await expect(outcomeRow(page).getByText("It reached 18,000 people.")).toBeVisible();
    await expect(page.locator("aside.rail")).toBeHidden();
  });

  test("blank words get a message that says what to do, and the name has to be on the list", async () => {
    const { id } = await signed();
    const blank = await update(id, "   ");
    expect(blank.status).toBe(422);
    expect(((await blank.json()) as { fields: Record<string, string> }).fields.value).toBe("Say what's happened since.");
    const stranger = await post(`/api/desk/receipts/${id}/add`, { field: "update", value: { text: "x" }, by: "Nobody Here" });
    expect(((await stranger.json()) as { fields: Record<string, string> }).fields.by).toBe("Pick who is adding this from your list of people.");
  });

  test("a second outcome is refused, and points to an update", async () => {
    const { id } = await signed();
    const second = await post(`/api/desk/receipts/${id}/add`, { field: "outcome", value: { summary: "A new outcome" }, by: "Mo Test" });
    expect(second.status).toBe(422);
    expect(((await second.json()) as { error: string }).error).toContain("Add an update");
  });

  test("an outcome added later is the only one that can be, and only blank parts of a cost can fill in", async () => {
    const { id } = await signed({ outcome: null });
    expect((await post(`/api/desk/receipts/${id}/add`, { field: "outcome", value: { summary: "It worked" }, by: "Mo Test" })).status).toBe(200);
    expect((await post(`/api/desk/receipts/${id}/add`, { field: "outcome", value: { summary: "Again" }, by: "Mo Test" })).status).toBe(422);

    const known = await post(`/api/desk/receipts/${id}/add`, { field: "cost", value: { total_usd: 99 }, by: "Mo Test" });
    expect(((await known.json()) as { error: string }).error).toContain("You can add only what was blank.");
    expect((await post(`/api/desk/receipts/${id}/add`, { field: "cost", value: { tokens: 500 }, by: "Mo Test" })).status).toBe(200);
    const again = await post(`/api/desk/receipts/${id}/add`, { field: "cost", value: { tokens: 501 }, by: "Mo Test" });
    expect(again.status).toBe(422);
  });

  test("the rail keeps these behind quiet buttons, one thing at a time, by keyboard", async ({ page }) => {
    const { id } = await signed();
    await go(page, `/receipts/${id}`);
    const rail = page.locator("aside.rail");
    await expect(rail.getByRole("button", { name: "Add an update" })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Add to the cost" })).toBeVisible();
    await expect(rail.getByRole("button", { name: "Withdraw it" })).toBeVisible();
    await expect(page.getByLabel("What's happened since?")).toHaveCount(0);

    await rail.getByRole("button", { name: "Add an update" }).focus();
    await page.keyboard.press("Enter");
    const words = page.getByLabel("What's happened since?");
    await expect(words).toBeFocused();
    await expect(rail.getByRole("button", { name: "Withdraw it" })).toHaveCount(0);
    await expect(rail).toContainText("It's dated today and carries this name. What was signed doesn't change.");

    await rail.getByRole("button", { name: "Add the update" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#add-error")).toHaveText("Say what's happened since.");
    await expect(words).toBeFocused();

    await rail.getByRole("button", { name: "Close" }).focus();
    await page.keyboard.press("Enter");
    await expect(rail.getByRole("button", { name: "Add an update" })).toBeFocused();

    await page.keyboard.press("Enter");
    await page.keyboard.type("It reached 18,000 people.");
    await rail.getByRole("button", { name: "Add the update" }).focus();
    await page.keyboard.press("Enter");
    await expect(outcomeRow(page)).toContainText("It reached 18,000 people.");
    await expect(page.getByTestId("added-note")).toContainText("What was signed hasn't changed, and the recheck still passes.");
    await expect(rail.getByRole("button", { name: "Add an update" })).toBeFocused();
    await expect(page.getByRole("heading", { name: "Stamped by Mo Test" })).toBeVisible();
  });

  test("Add to the cost offers only what's blank, and goes away once nothing is", async ({ page }) => {
    const { id } = await signed();
    await go(page, `/receipts/${id}`);
    await page.getByRole("button", { name: "Add to the cost" }).click();
    await expect(page.getByLabel("Total, in dollars")).toHaveCount(0);
    await expect(page.getByLabel("People's hours")).toHaveCount(0);
    await page.getByLabel("Tokens, if you track them").fill("500");
    await page.getByLabel("Tool fees, if you track them").fill("1");
    await page.locator("aside.rail").getByRole("button", { name: "Add to the cost" }).click();
    await expect(page.locator('[data-field="cost"]')).toContainText("500 tokens");
    await expect(page.locator("aside.rail").getByRole("button", { name: "Add to the cost" })).toHaveCount(0);
  });

  test("an update to a finished receipt works, and a withdrawn one takes no more", async () => {
    const { id } = await signed();
    expect((await update(id, "Still going")).status).toBe(200);
    expect((await post(`/api/desk/receipts/${id}/withdraw`, { reason: "Wrong", by: "Mo Test" })).status).toBe(200);
    const after = await update(id, "One more");
    expect(after.status).toBe(409);
    expect(checkProof(await proofOf(id))).toEqual([]);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`the update form and an updated receipt pass axe in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const { id } = await signed();
      const Axe = (await import("@axe-core/playwright")).default;
      const scan = async () => expect((await new Axe({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id)).toEqual([]);
      await update(id, "It reached 18,000 people.");
      await update(id, "Private words", { private: true });
      await go(page, `/receipts/${id}`);
      await page.waitForTimeout(1200);
      await scan();
      await page.getByRole("button", { name: "Add an update" }).click();
      await page.getByRole("button", { name: "Add the update" }).click();
      await expect(page.locator("#add-error")).toBeVisible();
      await scan();
      await go(page, `/verify/${id}`);
      await page.waitForTimeout(1200);
      await scan();
    });
  }
});
