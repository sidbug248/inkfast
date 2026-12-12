import { DatabaseSync } from "node:sqlite";
import { recheck } from "../src/lib/sealing.mjs";
import { expect, test, open } from "./helpers";

const countAudio = () => {
  (window as unknown as { audioCount: number }).audioCount = 0;
  const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor() {
      super();
      (window as unknown as { audioCount: number }).audioCount += 1;
    }
  };
};
const audioCount = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { audioCount: number }).audioCount);

test("stamp makes no sound by default", async ({ page }) => {
  await page.addInitScript(countAudio);
  await open(page, "/receipts/r-1039");
  await expect(page.getByRole("switch", { name: /Stamp sound/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  expect(await audioCount(page)).toBe(0);
});

test("sound toggle plays the stamp and is remembered", async ({ page }) => {
  await page.addInitScript(countAudio);
  await open(page, "/receipts/r-1039");
  await page.getByRole("switch", { name: /Stamp sound/ }).check({ force: true });
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("switch", { name: /Stamp sound/ })).toBeChecked();
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  expect(await audioCount(page)).toBe(1);
});

test("the seal lands heavily with motion allowed", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  const seal = page.getByTestId("seal");
  await expect(seal).toBeVisible();
  // It presses down, and the ink settles in clay before it dries to the stamp's colour, with a bloom where it hit.
  expect(await seal.evaluate((el) => getComputedStyle(el).animationName)).toBe("seal-press, seal-clay");
  expect(await page.locator(".ink-bloom").evaluate((el) => getComputedStyle(el).animationName)).toBe("ink-bloom");
  expect(await page.getByTestId("receipt").evaluate((el) => getComputedStyle(el).animationName)).toBe("paper-hit");
});

test("the stamp never blocks: focus and the next action are there while the seal is still falling", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  const seal = page.getByTestId("seal");
  await expect(seal).toBeVisible();
  await expect(page.getByRole("heading", { name: "Stamped by Priya Raman" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Open the verify page" })).toBeVisible();
  // The motion is still going when the result is already usable.
  expect(await seal.evaluate((el) => el.getAnimations().some((a) => a.playState === "running"))).toBe(true);
  expect(await page.locator(".stamp-shadow").count()).toBe(1);
  expect(await page.locator(".receipt-layout").evaluate((el) => getComputedStyle(el).animationName)).toBe("desk-knock");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the seal fades in, the paper stays still, and the result is the same", async ({ page }) => {
    await open(page, "/receipts/r-1039");
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    const seal = page.getByTestId("seal");
    await expect(seal).toBeVisible();
    expect(await seal.evaluate((el) => getComputedStyle(el).animationName)).toBe("seal-fade");
    expect(await page.getByTestId("receipt").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(await page.locator(".stamp-shadow").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await expect(page.getByTestId("announcer")).toContainText("Stamped. Approved by Priya Raman");
  });
});

test.describe("phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("vibration toggle appears, starts off, taps once on stamp once turned on, and can be turned off", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { taps: number }).taps = 0;
      navigator.vibrate = () => {
        (window as unknown as { taps: number }).taps += 1;
        return true;
      };
    });
    await open(page, "/receipts/r-1039");
    // Off until someone turns it on, like sound.
    await expect(page.getByRole("switch", { name: /Stamp vibration/ })).not.toBeChecked();
    await page.getByRole("switch", { name: /Stamp vibration/ }).check({ force: true });
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.getByTestId("seal")).toBeVisible();
    // The tap fires on a timer as the seal lands, so a busy machine can run a little late.
    await expect.poll(() => page.evaluate(() => (window as unknown as { taps: number }).taps)).toBe(1);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { taps: number }).taps)).toBe(1);

    await open(page, "/receipts/r-1040");
    await page.getByRole("switch", { name: /Stamp vibration/ }).uncheck({ force: true });
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    await expect(page.getByTestId("seal")).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => (window as unknown as { taps: number }).taps)).toBe(0);
  });
});

test("no vibration toggle on a desktop with nothing to vibrate", async ({ page }) => {
  // This test machine may have a touch screen, so the desktop case is set explicitly.
  await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", { value: 0 }));
  await open(page, "/receipts/r-1039");
  await expect(page.getByRole("switch", { name: /Stamp vibration/ })).toHaveCount(0);
});

test("no vibration toggle on a laptop with a touch screen, which can't vibrate", async ({ page }) => {
  // A touch screen with a mouse beside it: touch points, but the main pointer hovers and is fine.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "maxTouchPoints", { value: 10 });
    navigator.vibrate = () => true;
  });
  await open(page, "/receipts/r-1039");
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Stamp vibration/ })).toHaveCount(0);
});

test("all ten fields from the brief are on the receipt, in order", async ({ page }) => {
  await open(page, "/receipts/r-1038");
  await expect(page.locator(".fields dt")).toHaveText([
    "Work",
    "Made with",
    "Sources",
    "Risk tier",
    "Checks",
    "Approved by",
    "Cost",
    "Outcome",
    "Next",
    "Stamp",
  ]);
});

test("plain language is on for someone new on the desk, a verify page keeps its usual words, and a choice counts on both", async ({ browser }) => {
  // A browser that has never chosen anything.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await open(page, "/receipts/r-1041");
  await expect(page.getByRole("switch", { name: /Plain language/ })).toBeChecked();
  await expect(page.locator(".fields dt").first()).toHaveText("What was made");
  await open(page, "/verify/r-1038");
  await expect(page.getByRole("switch", { name: /Plain language/ })).not.toBeChecked();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");
  // Turning it off on the desk is remembered, there and on verify pages.
  await open(page, "/receipts/r-1041");
  await page.getByRole("switch", { name: /Plain language/ }).uncheck({ force: true });
  await open(page, "/receipts/r-1041");
  await expect(page.getByRole("switch", { name: /Plain language/ })).not.toBeChecked();
  await expect(page.locator(".fields dt").first()).toHaveText("Work");
  // Turning it on from a verify page counts on the desk too.
  await open(page, "/verify/r-1038");
  await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A real person signed it.");
  await open(page, "/receipts/r-1041");
  await expect(page.getByRole("switch", { name: /Plain language/ })).toBeChecked();
  await context.close();
});

test("plain language rewrites the receipt and is remembered", async ({ page }) => {
  await open(page, "/receipts/r-1041");
  await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
  await expect(page.locator(".fields dt").first()).toHaveText("What was made");
  await expect(page.getByTestId("receipt")).toContainText("The table has a wrong price.");
  await open(page, "/receipts/r-1041");
  await expect(page.getByRole("switch", { name: /Plain language/ })).toBeChecked();
  await expect(page.getByTestId("receipt")).toContainText("The table has a wrong price.");
});

test("a receipt with a failed check offers no way to approve it", async ({ page }) => {
  await open(page, "/receipts/r-1041");
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "This can't be stamped yet" })).toBeVisible();
  await expect(page.locator(".rail-stops")).toContainText("$88.00");
});

test("resetting the sample data clears stamps and policy", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  await page.getByRole("button", { name: "Reset the sample data" }).click();
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toBeVisible();
  await expect(page.getByTestId("announcer")).toBeEmpty();

  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect.poll(() => page.getByTestId("receipt").evaluate((el) => getComputedStyle(el).animationName)).toBe("paper-hit");
});

test("a new stamp's fingerprint is the real seal of what's stored, field by field", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();

  const db = new DatabaseSync("desk-data-test/demo.db", { readOnly: true });
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = 'r-1039'").get() as { doc: string }).doc);
  const salts = Object.fromEntries((db.prepare("SELECT path, salt FROM stamp_salts WHERE receipt_id = 'r-1039'").all() as { path: string; salt: string }[]).map((row) => [row.path, row.salt]));
  db.close();

  expect(doc.approved_by).toMatchObject({ name: "Priya Raman", role: "Head of Operations", at: "2026-11-06T15:42:00-05:00" });
  expect(doc.next).toEqual({ action: "Share the forecast with the buying team and lock holiday orders", owner: "Tomás Herrera", by: "2026-11-10" });
  expect(doc.risk_tier).toMatchObject({ level: "high", set_by: "policy", policy: "standard" });
  expect(recheck(doc, salts)).toEqual({ ok: true, changed: [] });
  const digest: string = doc.stamp.digest;
  await expect(page.locator('[data-field="stamp"] .figure')).toHaveText(`${digest.slice(0, 8)} ${digest.slice(8, 16)} ${digest.slice(16, 24)}`);
});
