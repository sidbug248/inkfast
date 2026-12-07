import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

// Larkmoor's sample shows every label a check can have, so the demo explains them by itself.
const label = (page: Page, name: string) => page.locator('[data-field="checks"] li', { hasText: name }).getByTestId("check-outcome");

test("the sample desk shows all five labels: pass, fail, approved exception, not applicable and unknown", async ({ page }) => {
  await open(page, "/receipts/r-1038");
  await expect(label(page, "Every price matches the approved price list")).toHaveText("Pass:");
  await expect(page.getByTestId("check-evidence").first()).toHaveText("Evidence: Price list check, Alder Street proposal. Attached by Grace Lindqvist, Nov 4, 2026. Private: the verify link only says it's attached.");
  // Marked passed, with nothing attached: unknown, never a pass.
  await expect(label(page, "Legal review of terms")).toHaveText("Unknown:");

  await open(page, "/receipts/r-1041");
  await expect(label(page, "Price table matches the January price list")).toHaveText("Fail:");

  await open(page, "/receipts/r-1037");
  await expect(label(page, "Prices converted to US dollars")).toHaveText("Not applicable:");
  await expect(page.locator('[data-field="checks"] li', { hasText: "Prices converted to US dollars" })).toContainText("Every catalog lists its prices in US dollars.");

  await open(page, "/receipts/r-1031");
  await expect(label(page, "Prices match the product sheet")).toHaveText("Approved exception:");
  await expect(page.getByTestId("exception-note")).toHaveText("Nadia Okafor approved this as an exception. Why: The product sheet is being reprinted this week. Nadia checked the prices against the online shop instead. It holds until Jan 29, 2027.");
  await open(page, "/verify/r-1031");
  await expect(page.locator(".verify-facts")).toContainText("Checks: 1 approved exception.");

});

test("private evidence shows on a verify page only as attached, still counts toward a pass, and never reaches the browser", async ({ page, request }) => {
  await open(page, "/verify/r-1038");
  await expect(page.getByTestId("check-evidence").first()).toHaveText("Evidence attached (private). Attached by Grace Lindqvist, Nov 4, 2026.");
  await expect(label(page, "Every price matches the approved price list")).toHaveText("Pass:");
  await expect(page.locator(".verify-facts")).toContainText("Checks: 2 pass, 1 unknown.");
  // Neither the page, nor its proof, nor its preview carries the name or the link.
  for (const path of ["/verify/r-1038", "/verify/r-1038/proof.json"]) {
    const body = await (await request.get(path)).text();
    expect(body).not.toContain("Price list check, Alder Street proposal");
    expect(body).not.toContain("larkmoor.example/checks/alder-street-prices");
  }
  // The proof still lets anyone see the seal covers it: by its hash, never its value.
  const proof = await (await request.get("/verify/r-1038/proof.json")).json();
  expect(JSON.stringify(proof)).toContain("checks/0.evidence/0");

  // Evidence its attacher made public shows its name and link.
  await open(page, "/verify/r-1037");
  await expect(page.getByTestId("check-evidence").first()).toHaveText("Evidence: Twenty prices checked against the catalogs. Attached by Grace Lindqvist, Nov 4, 2026.");
  await expect(page.getByTestId("check-evidence").first().getByRole("link")).toHaveAttribute("href", "https://larkmoor.example/checks/competitor-spot-check");
});
