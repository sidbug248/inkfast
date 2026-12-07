import { expect, open, SCREENS, test } from "./helpers";
import { pinnedLook } from "./support/platform";

// The settled look, pinned. The baselines were captured from the code as it stood before the engine,
// so a pass here proves moving to real storage changed nothing a person can see. Only the seal's rings
// and the printed fingerprint are masked, because those are drawn from the digest and are meant to change.
for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`look, ${colorScheme}`, () => {
    test.skip(!pinnedLook, "The look baselines are Windows screenshots taken in Edge, so they only run there.");
    test.use({ colorScheme });

    for (const screen of SCREENS) {
      test(`${screen.name} looks as settled`, async ({ page }) => {
        await open(page, screen.path);
        await expect(page).toHaveScreenshot(`${screen.name}-${colorScheme}.png`, {
          fullPage: true,
          animations: "disabled",
          mask: [page.getByTestId("seal"), page.getByTestId("mini-seal"), page.locator('[data-field="stamp"] .field-note')],
          maxDiffPixelRatio: 0.002,
        });
      });
    }
  });
}
