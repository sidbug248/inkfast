import { expect, test, open, SCREENS } from "./helpers";

// These rewrite the tracked images in screenshots/, so they only run when asked: npm run screenshots
test.skip(!process.env.INKFAST_SCREENSHOTS, "Run npm run screenshots to refresh the images.");
// The pictures show what someone new sees: a browser that hasn't chosen anything yet.
test.use({ storageState: { cookies: [], origins: [] } });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    for (const screen of SCREENS) {
      test(`screenshot ${screen.name}`, async ({ page }) => {
        await open(page, screen.path);
        await page.screenshot({ path: `screenshots/${screen.name}-${colorScheme}.png`, fullPage: true });
      });
    }

    test("screenshot the stamp moment", async ({ page }) => {
      await open(page, "/receipts/r-1039");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByTestId("seal")).toBeVisible();
      await page.waitForTimeout(900);
      await page.screenshot({ path: `screenshots/stamp-moment-${colorScheme}.png` });
    });

    test("screenshot the print, mid-feed", async ({ page }) => {
      await page.goto("/receipts/r-1039", { waitUntil: "commit" });
      await page.waitForTimeout(420);
      await page.screenshot({ path: `screenshots/print-moment-${colorScheme}.png` });
    });

    test("screenshot home after a stamp has landed on the spike", async ({ page }) => {
      await open(page, "/receipts/r-1039");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByTestId("seal")).toBeVisible();
      await open(page, "/");
      await expect(page.locator('.spiked [data-ticket="r-1039"]')).toBeVisible({ timeout: 4000 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `screenshots/home-after-stamp-${colorScheme}.png`, fullPage: true });
    });

    test("screenshot the verify page held to the light", async ({ page }) => {
      await open(page, "/verify/r-1038");
      await page.getByTestId("hold").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("receipt")).toHaveClass(/paper--lit/);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `screenshots/verify-lit-${colorScheme}.png`, fullPage: true });
    });

    test("screenshot the rescue after the patches land", async ({ page }) => {
      await open(page, "/rescue");
      await page.getByRole("button", { name: "Start the rescue" }).click();
      await expect(page.getByTestId("pilot")).toHaveClass(/paper--rescued/, { timeout: 3000 });
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `screenshots/rescue-patched-${colorScheme}.png`, fullPage: true });
    });
  });
}

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("screenshot home on a phone", async ({ page }) => {
    await open(page, "/");
    await page.screenshot({ path: "screenshots/phone-home-light.png", fullPage: true });
  });
});
