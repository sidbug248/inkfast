import { readFileSync } from "node:fs";
import { railTickets, spikeOrder } from "../src/lib/rail";
import type { Receipt } from "../src/lib/types";
import { expect, test, open } from "./helpers";

test("home hangs the open receipts on the rail and spikes the stamped ones", async ({ page }) => {
  await open(page, "/");
  const rail = page.locator(".tickets .ticket");
  await expect(rail).toHaveCount(4);
  await expect(rail.first()).toContainText("Holiday demand forecast");
  await expect(rail.first()).toContainText("Waiting");
  await expect(rail.nth(2)).toContainText("Needs a fix");
  const spiked = page.locator(".spiked .ticket");
  await expect(spiked).toHaveCount(8);
  await expect(spiked.locator(".mini-seal")).toHaveCount(8);
  await expect(page.locator(".zreport")).toContainText("Stamped8");
  await expect(page.locator(".zreport")).toContainText("All receipts this week12");
});

test("home says in one line that rebuilt pilot work is left out of its counts, and where it is", async ({ page }) => {
  await open(page, "/");
  const line = page.getByTestId("left-out-line");
  await expect(line).toHaveText("Not counted here: five receipts rebuilt from a stalled pilot. They're on Pilot rescue.");
  await line.getByRole("link", { name: "Pilot rescue" }).click();
  await expect(page).toHaveURL(/\/rescue$/);
});

test("New receipt and the list switch sit apart, not touching", async ({ page }) => {
  await open(page, "/");
  const button = (await page.getByRole("link", { name: "New receipt" }).boundingBox())!;
  const toggle = (await page.locator("label.toggle", { has: page.locator("[data-view-toggle]") }).boundingBox())!;
  expect(toggle.x - (button.x + button.width)).toBeGreaterThanOrEqual(12);
});

test("every slip on the spike shows its title, uncovered, and the newest sits in front", async ({ page }) => {
  await open(page, "/");
  const titles = page.locator(".spiked .ticket-title");
  const count = await titles.count();
  for (let i = 0; i < count; i += 1) {
    const covered = await titles.nth(i).evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + 12, box.top + box.height / 2);
      return !(hit && (el.contains(hit) || hit.contains(el)));
    });
    expect(covered, `slip ${i + 1} title is visible`).toBe(false);
  }
  // Newest signature is the last slip, drawn whole in front of the stack.
  const sample: { status: string; stamp: { stamped_at: string } | null; work: { title: string } }[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
  const newest = sample.filter((r) => r.stamp).sort((a, b) => Date.parse(b.stamp!.stamped_at) - Date.parse(a.stamp!.stamped_at))[0];
  await expect(page.locator(".spiked .ticket").last()).toContainText(newest.work.title);
  const zIndexes = await page.locator(".spiked .ticket").evaluateAll((els) => els.map((el) => Number(getComputedStyle(el).zIndex)));
  expect([...zIndexes].sort((a, b) => a - b)).toEqual(zIndexes);
});

test("after stamping, the ticket flies from the rail to the spike and the status line says so", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  await open(page, "/");
  // It hangs on the rail for half a second with the new stamp landing on it, then flies to the spike,
  // which takes the hit. Page load can outlast the hang, so the landing is what gets checked.
  await expect(page.locator('.spiked [data-ticket="r-1039"]')).toBeVisible({ timeout: 4000 });
  await expect(page.locator(".spike--hit")).toHaveCount(1, { timeout: 4000 });
  await expect(page.locator('.tickets [data-ticket="r-1039"]')).toHaveCount(0);
  await expect(page.getByTestId("home-status")).toHaveText("Holiday demand forecast stamped. 1 waiting, 9 stamped.");
  await expect(page.locator(".tickets .ticket")).toHaveCount(3);
  await expect(page.locator(".spiked .ticket")).toHaveCount(9);
  // Once seen, it does not play again.
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator('.spiked [data-ticket="r-1039"]')).toBeVisible();
  await expect(page.locator(".mini-seal--landing")).toHaveCount(0);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the stamped ticket is simply on the spike, and the status line still speaks", async ({ page }) => {
    await open(page, "/receipts/r-1039");
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.getByTestId("seal")).toBeVisible();
    await open(page, "/");
    await expect(page.locator('.spiked [data-ticket="r-1039"]')).toBeVisible();
    await expect(page.locator(".ticket--flying")).toHaveCount(0);
    await page.waitForTimeout(1500);
    await expect(page.locator(".spike--hit")).toHaveCount(0);
    await expect(page.getByTestId("home-status")).toHaveText("Holiday demand forecast stamped. 1 waiting, 9 stamped.");
  });
});

test("view as list shows the roll, is remembered, and answers to the v key", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator(".roll")).toHaveCount(0);
  await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
  await expect(page.locator(".roll")).toBeVisible();
  await expect(page.locator(".roll .line")).toHaveCount(12);
  await expect(page.locator(".tickets")).toHaveCount(0);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator(".roll")).toBeVisible();
  await page.keyboard.press("v");
  await expect(page.locator(".tickets")).toBeVisible();
  await expect(page.locator(".roll")).toHaveCount(0);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toContainText("switch between the rail and the list");
});

test("j and k walk the tickets on the rail and then the spike", async ({ page }) => {
  await open(page, "/");
  await page.keyboard.press("j");
  await expect(page.getByRole("link", { name: "Holiday demand forecast", exact: true })).toBeFocused();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("j");
  await expect(page.locator(".spiked .ticket-title").first()).toBeFocused();
  await page.keyboard.press("k");
  await expect(page.getByRole("link", { name: "Vendor scorecard, fall review", exact: true })).toBeFocused();
});

test("past fifteen open receipts the rail folds the rest into one more ticket", () => {
  const fake = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r-${i}` }) as unknown as Receipt);
  expect(railTickets(fake(4), false)).toEqual({ shown: fake(4), folded: [] });
  expect(railTickets(fake(15), false).folded).toHaveLength(0);
  const folded = railTickets(fake(23), false);
  expect(folded.shown).toHaveLength(14);
  expect(folded.folded).toHaveLength(9);
  expect(railTickets(fake(23), true).folded).toHaveLength(0);
  const stamped = (id: string, at: string) => ({ id, stamp: { stamped_at: at } }) as unknown as Receipt;
  expect(spikeOrder([stamped("a", "2026-11-01T10:00:00Z"), stamped("b", "2026-11-03T10:00:00Z")]).map((r) => r.id)).toEqual(["b", "a"]);
});

test("Only what's waiting on me narrows the week to one person's work, and is remembered", async ({ page }) => {
  await open(page, "/");
  const answer = await page.getByRole("heading", { level: 1 }).textContent();
  await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
  await page.getByRole("switch", { name: /Only what's waiting on me/ }).check({ force: true });
  // Nobody picked yet: it asks, and says this is a chosen name, not a login.
  await expect(page.getByTestId("mine-line")).toHaveText("Choose your name to see what's waiting on you. This is the name picked on this computer, not a login.");
  await page.getByLabel("Who you are").selectOption("Grace Lindqvist");
  await expect(page.getByTestId("mine-line")).toHaveText("Waiting on Grace Lindqvist this week: 2 to sign. This is the name picked on this computer, not a login.");
  const hrefs = () => page.locator("[data-line-link]").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  expect((await hrefs()).sort()).toEqual(["/receipts/r-1039", "/receipts/r-1040"]);
  // The answer above is still about the whole week.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(answer!);

  await page.getByLabel("Who you are").selectOption("Ben Aldous");
  await expect(page.getByTestId("mine-line")).toHaveText("Waiting on Ben Aldous this week: 1 to fix and 3 next steps to take. This is the name picked on this computer, not a login.");
  // Remembered on this computer.
  await page.reload();
  await expect(page.getByRole("switch", { name: /Only what's waiting on me/ })).toBeChecked();
  await expect(page.getByTestId("mine-line")).toContainText("Waiting on Ben Aldous this week");
  await page.getByLabel("Who you are").selectOption("Mei Tanaka");
  await expect(page.getByTestId("mine-line")).toHaveText("Nothing this week is waiting on Mei Tanaka. This is the name picked on this computer, not a login.");
  await expect(page.locator("[data-line-link]")).toHaveCount(0);
  // Off shows the whole week again.
  await page.getByRole("switch", { name: /Only what's waiting on me/ }).uncheck({ force: true });
  await expect(page.getByTestId("mine-line")).toHaveCount(0);
  expect((await hrefs()).length).toBeGreaterThan(2);
});

test("Waiting on me works by keyboard alone", async ({ page }) => {
  await open(page, "/");
  const toggle = page.getByRole("switch", { name: /Only what's waiting on me/ });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Who you are")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("mine-line")).toContainText("this week");
});
