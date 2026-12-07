import { type Page } from "@playwright/test";
import { expect, test, evidence, open, SCREENS } from "./helpers";

const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex='0']";

/** Reads what the keyboard user is on, and whether a visible focus ring is drawn on it. */
const describeFocus = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const style = getComputedStyle(el);
    const after = getComputedStyle(el, "::after");
    const ring = (s: CSSStyleDeclaration) => s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
    const box = el.getBoundingClientRect();
    const label = (el as HTMLInputElement).labels?.[0]?.innerText;
    const name = (el.getAttribute("aria-label") || label || el.innerText || "").trim().replace(/\s+/g, " ");
    const hit = document.elementFromPoint(box.left + Math.min(box.width / 2, 8), box.top + Math.min(box.height / 2, 8));
    return {
      tag: el.tagName.toLowerCase(),
      name: name.slice(0, 70),
      ring: ring(style) || ring(after),
      inViewport: box.bottom > 0 && box.top < window.innerHeight,
      notObscured: !!hit && (el.contains(hit) || hit.contains(el) || !!hit.closest("label")?.contains(el)),
    };
  });

const report: string[] = [];

for (const screen of SCREENS) {
  test(`walk ${screen.name} by Tab alone`, async ({ page }) => {
    await open(page, screen.path);
    // Tracks which elements the keyboard actually reaches.
    await page.evaluate(() => {
      const seen = new Set<Element>();
      (window as unknown as { seen: Set<Element> }).seen = seen;
      document.addEventListener("focusin", (event) => seen.add(event.target as Element));
    });

    const stops: NonNullable<Awaited<ReturnType<typeof describeFocus>>>[] = [];
    let wrapped = false;
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press("Tab");
      const focus = await describeFocus(page);
      if (!focus) {
        wrapped = true;
        break;
      }
      stops.push(focus);
    }

    report.push(`\n${screen.name} (${screen.path}): ${stops.length} stops`);
    stops.forEach((stop, index) => report.push(`  ${index + 1}. ${stop.tag}: ${stop.name}`));

    expect(wrapped, "Tab leaves the page instead of getting trapped").toBe(true);

    // Every interactive element gets reached. A radio group is one stop, by design: arrows move inside it.
    const missed = await page.locator(FOCUSABLE).evaluateAll((els) => {
      const seen = (window as unknown as { seen: Set<Element> }).seen;
      return els
        // Inside a closed disclosure isn't a stop yet. Its summary is, and opening it is tested with the tape.
        .filter((el) => !el.closest("details:not([open])") || el.tagName === "SUMMARY")
        .filter((el) => {
          const input = el as HTMLInputElement;
          if (el.closest("dialog") || input.disabled || el.getClientRects().length === 0) return false;
          if (input.type === "radio" && !input.checked) return false;
          return !seen.has(el);
        })
        .map((el) => el.outerHTML.slice(0, 120));
    });
    expect(missed, "elements the keyboard never reached").toEqual([]);
    expect(stops[0].name, "first stop is the skip link").toBe("Skip to main content");
    for (const stop of stops) {
      expect(stop.ring, `${stop.name} shows a focus ring`).toBe(true);
      expect(stop.inViewport, `${stop.name} scrolls into view`).toBe(true);
      expect(stop.notObscured, `${stop.name} is not covered`).toBe(true);
    }
  });
}

test("skip link jumps to main content", async ({ page }) => {
  await open(page, "/");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});

test("the whole job by keyboard: find a receipt, stamp it, open the verify page", async ({ page }) => {
  await open(page, "/");
  await expect(page.getByTestId("verdict-detail")).toHaveText("Two receipts wait for your stamp, and two need a fix.");

  await page.keyboard.press("j");
  await expect(page.getByRole("link", { name: "Holiday demand forecast", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/r-1039/);
  await expect(page.getByRole("heading", { name: "Holiday demand forecast" })).toBeVisible();

  // "a" only moves focus. It takes Enter to sign, so a stray key can't stamp anything.
  await page.keyboard.press("a");
  await expect(page.getByRole("button", { name: "Approve and stamp" })).toBeFocused();
  await expect(page.getByTestId("seal")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(page.getByTestId("seal")).toBeVisible();
  await expect(page.getByTestId("announcer")).toContainText(
    "Stamped. Approved by Priya Raman on Nov 6, 2026 at 3:42 PM. Next: Share the forecast with the buying team and lock holiday orders. Tomás Herrera owns this, due Nov 10, 2026.",
  );
  await expect(page.getByRole("heading", { name: "Stamped by Priya Raman" })).toBeFocused();

  // The next step comes first, with its quiet "Mark it done", then the links, in the order the rail reads.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Mark it done" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Open the verify page" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/verify\/r-1039/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A named person signed it.");

  await open(page, "/");
  await expect(page.getByTestId("verdict-detail")).toHaveText("One receipt waits for your stamp, and two need a fix.");
});

test("approve form errors are announced and focused", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  const action = page.getByLabel("What happens", { exact: true });
  await action.focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.press("a");
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "Approve and stamp" }).focus();
  await page.keyboard.press("Enter");
  await expect(action).toBeFocused();
  await expect(action).toHaveAttribute("aria-invalid", "true");
  await expect(action).toHaveAccessibleDescription("Write what happens next, so someone can act on it.");
  await expect(page.getByTestId("seal")).toHaveCount(0);
});

test("typing in a field never fires a shortcut", async ({ page }) => {
  await open(page, "/receipts/r-1039");
  const action = page.getByLabel("What happens", { exact: true });
  await action.focus();
  await page.keyboard.type("hrp");
  await expect(page).toHaveURL(/r-1039/);
  await expect(action).toHaveValue(/hrp/);
});

test("policy by keyboard: arrow to a preset, apply, focus lands on the result", async ({ page }) => {
  await open(page, "/policy");
  await page.getByRole("radio", { name: /Standard/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: /Strict/ })).toBeChecked();
  await expect(page.getByText("One open receipt moves: Vendor scorecard, fall review, from Medium to High.")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Use Strict" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Strict is now your policy." })).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your policy is Strict.");

  await open(page, "/receipts/r-1042");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");
  // A stamped receipt keeps the tier it was signed under.
  await open(page, "/receipts/r-1034");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("Medium");
});

test("shortcut list opens, traps focus, closes on Escape and returns focus", async ({ page }) => {
  await open(page, "/");
  const opener = page.getByRole("button", { name: "Keyboard shortcuts" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("dialog") || document.activeElement === document.body)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(opener).toBeFocused();
});

test("single-key shortcuts can be turned off, and stay off (WCAG 2.1.4)", async ({ page }) => {
  await open(page, "/");
  await page.keyboard.press("?");
  await page.getByRole("switch", { name: /Single-key shortcuts/ }).uncheck({ force: true });
  await page.keyboard.press("Escape");
  await page.keyboard.press("p");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("j");
  await expect(page.getByRole("link", { name: "Holiday demand forecast", exact: true })).not.toBeFocused();

  await page.reload({ waitUntil: "networkidle" });
  await page.keyboard.press("p");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("every page has a unique, useful title and one main landmark", async ({ page }) => {
  const titles = new Set<string>();
  for (const screen of SCREENS) {
    await open(page, screen.path);
    titles.add(await page.title());
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }
  expect(titles.size).toBe(SCREENS.length);
});

test.afterAll(() => {
  if (report.length) evidence("keyboard-walk.txt", `Tab order recorded by the automated keyboard walk.${report.join("\n")}\n`);
});
