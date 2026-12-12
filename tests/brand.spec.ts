import { expect, test, open } from "./helpers";

// The brand pass (Dec 11, 2026): the ink-drop mark, Fredoka for the brand voice, the mascot where the app talks to
// the person, numbers that count up, toasts, and clay only at the moment of stamping.

test("the top bar carries the ink-drop mark and the wordmark in Fredoka, and the mark inverts in the dark", async ({ page }) => {
  await open(page, "/");
  const mark = page.locator(".wordmark [data-testid=logo-mark]");
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(".wordmark")).toHaveText("Inkfast");
  expect(await page.locator(".wordmark").evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Fredoka");
  const square = () => mark.locator("rect").first().evaluate((el) => getComputedStyle(el).fill);
  expect(await square()).toBe("rgb(31, 39, 66)");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await square()).toBe("rgb(244, 239, 230)");
});

test("Fredoka is served from this site and sets the titles, while Atkinson keeps the reading text", async ({ page }) => {
  await open(page, "/");
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('600 20px "Fredoka"'))).toBe(true);
  expect(await page.locator("#answer").evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Fredoka");
  expect(await page.locator(".home-detail").evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Atkinson Hyperlegible Next");
  const font = await page.request.get("/fonts/fredoka-latin.ttf");
  expect(font.ok()).toBe(true);
});

test("the mascot is decoration only: hidden from screen readers and never printed", async ({ page }) => {
  await open(page, "/");
  await page.locator("[data-mine-toggle]").check();
  const mascot = page.locator(".home-mine .mascot");
  await expect(mascot).toBeVisible();
  await expect(mascot).toHaveAttribute("alt", "");
  await expect(mascot).toHaveAttribute("aria-hidden", "true");
  await expect(mascot).toHaveAttribute("data-pose", "pose-reviewing");
  await page.emulateMedia({ media: "print" });
  await expect(mascot).toBeHidden();
});

test("a signed receipt shows the approved pose beside who signed it", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.locator('.mascot[data-pose="pose-approved"]')).toBeVisible();
});

test("the week's totals count up, but the real number is the text from the start", async ({ page }) => {
  await open(page, "/");
  await page.locator("[data-view-toggle]").check();
  const total = page.locator(".totals div").last().locator("dd");
  // The text is the real total at once; only the drawing rolls.
  await expect(total).toHaveText(/^\d+$/);
  await expect(page.locator(".totals .count-up[data-shown]")).toHaveCount(0);
});

test("stamping says so in a toast, which the eyes see and screen readers skip", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("toast")).toHaveText("Stamped by Priya Raman");
  await expect(page.locator(".toast-host")).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByTestId("announcer")).toContainText("Stamped. Approved by Priya Raman");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("no clay, no bloom, no counting: the end state is there at once", async ({ page }) => {
    await open(page, "/");
    await page.locator("[data-view-toggle]").check();
    await expect(page.locator(".totals .count-up[data-shown]")).toHaveCount(0);
    await open(page, "/receipts/r-1039");
    await page.getByRole("button", { name: "Approve and stamp" }).click();
    const seal = page.getByTestId("seal");
    await expect(seal).toBeVisible();
    expect(await seal.evaluate((el) => getComputedStyle(el).animationName)).toBe("seal-fade");
    await expect(page.locator(".ink-bloom")).toBeHidden();
    expect(await page.getByTestId("toast").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });
});
