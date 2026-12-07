import AxeBuilder from "@axe-core/playwright";
import { type Page } from "@playwright/test";
import { expect, test, evidence, open, SCREENS } from "./helpers";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const log: string[] = [];

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  log.push(`${label}: ${results.violations.length} violations, ${results.passes.length} rules passed, ${results.incomplete.length} needing review`);
  for (const item of results.incomplete) log.push(`  review: ${item.id} on ${item.nodes.length} node(s)`);
  const summary = results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);

  // The paper's torn edges and grain are pseudo-elements, and axe won't judge contrast near those: it
  // marks the text "needs review" and moves on. The same goes for the tickets' edges and grain, the
  // creases on the crumpled pilot and the stamp's falling shadow. Remove those decorative layers for a
  // moment so contrast really gets measured. The watermark and the tape patches stay, since they sit
  // where text is read.
  const edges = await page.addStyleTag({
    content: ".paper::before, .paper::after, .ticket::before, .ticket::after, .zreport::after, .creases, .stamp-shadow { display: none !important; }",
  });
  const contrast = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  await edges.evaluate((el) => (el as Element).remove());
  const measured = contrast.passes.flatMap((r) => r.nodes).length;
  const unmeasured = contrast.incomplete.flatMap((r) => r.nodes).map((n) => `${n.target.join(" ")}: ${n.any[0]?.data?.messageKey ?? "unknown"}`);
  log.push(`  contrast: ${measured} nodes measured and passed, ${contrast.violations.flatMap((r) => r.nodes).length} failed, ${unmeasured.length} not measurable`);
  for (const item of unmeasured) log.push(`    not measurable: ${item}`);
  expect(
    contrast.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message}`)),
    `contrast on ${label}`,
  ).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`axe, ${colorScheme}`, () => {
    test.use({ colorScheme });

    for (const screen of SCREENS) {
      test(screen.name, async ({ page }) => {
        await open(page, screen.path);
        await scan(page, `${screen.name}, ${colorScheme}`);
      });
    }

    test("receipt just stamped", async ({ page }) => {
      await open(page, "/receipts/r-1039");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByTestId("seal")).toBeVisible();
      await page.waitForTimeout(600);
      await scan(page, `receipt just stamped, ${colorScheme}`);
    });

    test("rescue after the rescue starts", async ({ page }) => {
      await open(page, "/rescue");
      await page.getByRole("button", { name: "Start the rescue" }).click();
      await expect(page.getByTestId("pilot")).toHaveClass(/paper--rescued/, { timeout: 3000 });
      await scan(page, `rescue, patches on, ${colorScheme}`);
    });

    test("verify page held to the light", async ({ page }) => {
      await open(page, "/verify/r-1038");
      await page.getByTestId("hold").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("receipt")).toHaveClass(/paper--lit/);
      await page.waitForTimeout(450);
      await scan(page, `verify held to the light, ${colorScheme}`);
    });

    test("verify page for a receipt stamped in this browser", async ({ page }) => {
      await open(page, "/receipts/r-1039");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByTestId("seal")).toBeVisible();
      await open(page, "/verify/r-1039");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Yes");
      await scan(page, `verify after stamping, ${colorScheme}`);
    });

    test("approve form showing errors", async ({ page }) => {
      await open(page, "/receipts/r-1039");
      await page.getByLabel("What happens", { exact: true }).fill("");
      await page.getByLabel("By when").fill("");
      await page.getByRole("button", { name: "Approve and stamp" }).click();
      await expect(page.getByText("Write what happens next")).toBeVisible();
      await scan(page, `approve form errors, ${colorScheme}`);
    });

    test("plain language on", async ({ page }) => {
      await open(page, "/receipts/r-1041");
      await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
      await expect(page.getByText("How careful to be")).toBeVisible();
      await scan(page, `plain language on, ${colorScheme}`);
    });

    test("waiting on me, on This week and History", async ({ page }) => {
      await open(page, "/");
      await page.getByRole("switch", { name: /Only what's waiting on me/ }).check({ force: true });
      await page.getByLabel("Who you are").selectOption("Grace Lindqvist");
      await expect(page.getByTestId("mine-line")).toContainText("Waiting on Grace Lindqvist");
      await scan(page, `waiting on me, ${colorScheme}`);
      await open(page, "/history?waiting=Ben+Aldous");
      await expect(page.getByTestId("history-waiting-shown")).toBeVisible();
      await scan(page, `history waiting on, ${colorScheme}`);
    });

    test("next step marked done, on the receipt and the verify page", async ({ page }) => {
      await open(page, "/receipts/r-1032");
      const mark = page.getByTestId("next-step-mark");
      await mark.getByRole("button", { name: "Mark it done" }).click();
      await expect(mark.getByLabel("Who is marking it done")).toBeFocused();
      await scan(page, `next step mark open, ${colorScheme}`);
      await mark.getByRole("button", { name: "Mark it done" }).click();
      await expect(page.getByTestId("next-step-done")).toBeVisible();
      await scan(page, `next step marked done, ${colorScheme}`);
      await open(page, "/verify/r-1032");
      await expect(page.getByTestId("next-step-done")).toBeVisible();
      await scan(page, `verify page, next step done, ${colorScheme}`);
    });

    test("shortcut list open", async ({ page }) => {
      await open(page, "/");
      await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await scan(page, `shortcut list open, ${colorScheme}`);
    });

    test("policy preview and result", async ({ page }) => {
      await open(page, "/policy");
      await page.getByRole("radio", { name: /Strict/ }).check({ force: true });
      await expect(page.getByRole("button", { name: "Use Strict" })).toBeVisible();
      await scan(page, `policy preview, ${colorScheme}`);
      await page.getByRole("button", { name: "Use Strict" }).click();
      await expect(page.getByRole("heading", { name: "Strict is now your policy." })).toBeVisible();
      await scan(page, `policy result, ${colorScheme}`);
    });

    test("not found", async ({ page }) => {
      await open(page, "/verify/does-not-exist");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("can't find");
      await scan(page, `not found, ${colorScheme}`);
    });
  });
}

test.describe("phone width", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  for (const screen of SCREENS) {
    test(`${screen.name} reflows at 320px with no sideways scroll`, async ({ page }) => {
      await open(page, screen.path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await scan(page, `${screen.name}, 320px`);
    });
  }
});

test.afterAll(() => {
  evidence("axe-results.txt", `${log.join("\n")}\n`);
});
