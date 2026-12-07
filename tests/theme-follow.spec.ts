import { expect, test, open } from "./helpers";

test("the theme button says the right thing when the computer's theme changes while the page is open", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, "/");
  await expect(page.getByRole("button", { name: "Use dark theme" })).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.getByRole("button", { name: "Use light theme" })).toBeVisible();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.getByRole("button", { name: "Use dark theme" })).toBeVisible();
});
