import { expect, test, open } from "./helpers";

const pilotFilter = (page: import("@playwright/test").Page) => page.getByTestId("pilot").evaluate((el) => getComputedStyle(el).filter);

test("a stalled pilot arrives crumpled, with a hole torn where each missing field should be", async ({ page }) => {
  await open(page, "/rescue");
  const pilot = page.getByTestId("pilot");
  await expect(pilot).toHaveClass(/paper--crumpled/);
  expect(await pilotFilter(page)).toContain("url(");
  await expect(pilot.locator(".hole")).toHaveCount(4);
  await expect(pilot.locator(".hole-label")).toHaveText(["Missing owner", "Missing sources", "Missing risk tier", "Missing outcome"]);
  await expect(pilot.locator(".patch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start the rescue" })).toBeVisible();
});

test("starting the rescue smooths the paper and tapes a week's fix over every hole", async ({ page }) => {
  await open(page, "/rescue");
  await page.getByRole("button", { name: "Start the rescue" }).click();
  const pilot = page.getByTestId("pilot");
  await expect(pilot).toHaveClass(/paper--smoothing/);
  await expect(pilot).toHaveClass(/paper--rescued/, { timeout: 3000 });
  await expect(pilot).not.toHaveClass(/paper--crumpled/);
  expect(await pilotFilter(page)).not.toContain("url(");
  await expect(pilot.locator(".patch")).toHaveCount(4);
  await expect(pilot.locator(".patch").first()).toContainText("Week 1: Name one owner who can say go or no-go.");
  await expect(pilot.locator(".patch").last()).toContainText("Week 4:");
  const result = page.getByTestId("rescue-result");
  await expect(result).toHaveText("Rescue plan laid out. 4 fixes, one per week.");
  await expect(result).toBeFocused();
  await expect(page.getByRole("button", { name: "Start the rescue" })).toHaveCount(0);

  // It stays rescued, and the sample reset crumples it again.
  await page.reload({ waitUntil: "networkidle" });
  await expect(pilot).toHaveClass(/paper--rescued/);
  await expect(pilot.locator(".patch")).toHaveCount(4);
  await page.getByRole("button", { name: "Reset the sample data" }).click();
  await expect(pilot).toHaveClass(/paper--crumpled/);
  await expect(pilot.locator(".patch")).toHaveCount(0);
});

test("the patches read as fixes to a screen reader, under the holes they cover", async ({ page }) => {
  await open(page, "/rescue");
  await page.getByRole("button", { name: "Start the rescue" }).click();
  await expect(page.getByTestId("pilot")).toHaveClass(/paper--rescued/, { timeout: 3000 });
  const owner = page.locator('[data-break="owner"]');
  await expect(owner).toContainText("Missing owner");
  await expect(owner.locator(".patch")).toHaveText("Fix, Week 1: Name one owner who can say go or no-go.");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the paper is flat from the start, with the holes outlined, and the patches appear at once", async ({ page }) => {
    await open(page, "/rescue");
    const pilot = page.getByTestId("pilot");
    expect(await pilotFilter(page)).not.toContain("url(");
    await expect(pilot.locator(".hole")).toHaveCount(4);
    await page.getByRole("button", { name: "Start the rescue" }).click();
    await expect(pilot.locator(".patch")).toHaveCount(4);
    expect(await pilot.locator(".patch").first().evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await expect(page.getByTestId("rescue-result")).toHaveText("Rescue plan laid out. 4 fixes, one per week.");
  });
});

test("Larkmoor's rebuilt receipts carry the rebuilt mark and both tier lines, and nothing else of theirs moves", async ({ page }) => {
  await open(page, "/receipts/rb-203");
  await expect(page.locator(".rebuilt-mark")).toHaveText("Rebuilt copy");
  await expect(page.locator(".receipt-head")).toContainText("Rebuilt from records dated");
  const tier = page.locator('[data-field="risk_tier"]');
  await expect(tier).toContainText("High");
  await expect(tier).toContainText("Worked out today by the Standard policy.");
  await expect(page.getByTestId("tier-when-it-ran")).toHaveText(/Missing when it ran\s*No tier was set\./);
  // The trail still marks the tier as missing, because it was missing when the pilot ran.
  await open(page, "/rescue");
  await expect(page.getByRole("link", { name: "Second batch of 124 draft credit memos" }).locator("..")).toContainText("tier");
});
