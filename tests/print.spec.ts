import { expect, test, open } from "./helpers";

const animations = (page: import("@playwright/test").Page) => page.getByTestId("receipt").evaluate((el) => getComputedStyle(el).animationName);

test("a receipt prints the first time it opens, and only then", async ({ page }) => {
  await open(page, "/receipts/r-1039", { print: true });
  // The head script started the feed before React was awake, so no frame showed the whole receipt first.
  await expect(page.locator("html")).toHaveAttribute("data-print", "pending");
  expect(await animations(page)).toContain("feed");
  // Everything is in the page from the start. Only its paint is delayed.
  await expect(page.locator(".fields dt")).toHaveCount(10);
  await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending", { timeout: 3000 });
  expect(await animations(page)).toBe("none");

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending");
  expect(await animations(page)).toBe("none");
});

test("a client-side navigation prints a receipt not yet seen, once", async ({ page }) => {
  await open(page, "/", { print: true });
  await page.getByRole("link", { name: "Allergen FAQ for retail partners", exact: true }).click();
  await expect(page).toHaveURL(/r-1040/);
  await expect(page.getByTestId("receipt")).toHaveClass(/paper--printing/);
  await expect(page.getByTestId("receipt")).not.toHaveClass(/paper--printing/, { timeout: 3000 });
  await page.goBack({ waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Allergen FAQ for retail partners", exact: true }).click();
  await expect(page).toHaveURL(/r-1040/);
  await page.waitForTimeout(150);
  expect(await animations(page)).toBe("none");
});

test("the verify page prints once too", async ({ page }) => {
  await open(page, "/verify/r-1038", { print: true });
  await expect(page.locator("html")).toHaveAttribute("data-print", "pending");
  await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending", { timeout: 3000 });
  await page.reload({ waitUntil: "networkidle" });
  expect(await animations(page)).toBe("none");
});

test("resetting the sample data lets a receipt print again", async ({ page }) => {
  await open(page, "/receipts/r-1039", { print: true });
  await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending", { timeout: 3000 });
  await page.getByRole("button", { name: "Reset the sample data" }).click();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-print", "pending");
});

test("the print makes no sound by default", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { audioCount: number }).audioCount = 0;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor() {
        super();
        (window as unknown as { audioCount: number }).audioCount += 1;
      }
    };
  });
  await open(page, "/receipts/r-1039", { print: true });
  await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending", { timeout: 3000 });
  expect(await page.evaluate(() => (window as unknown as { audioCount: number }).audioCount)).toBe(0);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the receipt is simply there, and still counts as printed", async ({ page }) => {
    await open(page, "/receipts/r-1039", { print: true });
    await expect(page.locator("html")).not.toHaveAttribute("data-print", "pending");
    expect(await animations(page)).toBe("none");
    await expect(page.locator(".fields dt")).toHaveCount(10);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("receipts-printed-v1") ?? "[]"))).toContain("r-1039");
  });
});
