import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ogFacts } from "../src/lib/og-facts";
import { redact } from "../src/lib/redact";
import type { Receipt } from "../src/lib/types";
import { expect, test, open } from "./helpers";

test("hold it to the light: press and hold shows the watermark, letting go hides it", async ({ page }) => {
  await open(page, "/verify/r-1038");
  const hold = page.getByTestId("hold");
  const paper = page.getByTestId("receipt");
  await expect(hold).toHaveAttribute("aria-pressed", "false");
  expect(await page.getByTestId("watermark").evaluate((el) => getComputedStyle(el).opacity)).toBe("0");

  // The verify facts can run long enough to push the button below the window, so it comes into view first.
  await hold.scrollIntoViewIfNeeded();
  const box = (await hold.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(hold).toHaveAttribute("aria-pressed", "true");
  await expect(paper).toHaveClass(/paper--lit/);
  const digest: string = JSON.parse(readFileSync("data/receipts.json", "utf8")).find((r: { id: string }) => r.id === "r-1038").stamp.digest;
  await expect(page.getByTestId("hold-status")).toContainText(`Watermark shown. It is drawn from the same fingerprint as the stamp: ${digest.slice(0, 8)}`);
  await page.waitForTimeout(450);
  expect(Number(await page.getByTestId("watermark").evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.3);
  await page.mouse.up();
  await expect(hold).toHaveAttribute("aria-pressed", "false");
  await expect(paper).not.toHaveClass(/paper--lit/);
});

test("the keyboard toggles the light instead of holding it", async ({ page }) => {
  await open(page, "/verify/r-1038");
  const hold = page.getByTestId("hold");
  await hold.focus();
  await page.keyboard.press("Enter");
  await expect(hold).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(" ");
  await expect(hold).toHaveAttribute("aria-pressed", "false");
});

test("the hold button refuses a phone's long-press menu", async ({ page }) => {
  await open(page, "/verify/r-1038");
  const styles = await page.getByTestId("hold").evaluate((el) => {
    const style = getComputedStyle(el);
    return { select: style.userSelect || style.webkitUserSelect, touch: style.touchAction, callout: style.getPropertyValue("-webkit-touch-callout") };
  });
  expect(styles.select).toBe("none");
  expect(styles.touch).toBe("none");
  const prevented = await page.getByTestId("hold").evaluate((el) => !el.dispatchEvent(new MouseEvent("contextmenu", { cancelable: true, bubbles: true })));
  expect(prevented).toBe(true);
});

test("an unsigned receipt has nothing to hold to the light", async ({ page }) => {
  await open(page, "/verify/r-1039");
  await expect(page.getByTestId("hold")).toHaveCount(0);
  await expect(page.getByTestId("watermark")).toHaveCount(0);
});

test("plain language on the verify page rewrites the verdict, the facts and the labels", async ({ page }) => {
  await open(page, "/verify/r-1038");
  await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A real person signed it.");
  await expect(page.locator(".verify-facts")).toContainText("Grace Lindqvist said yes to this work on Nov 5, 2026.");
  // Two of its checks have evidence attached. The legal review is marked passed with nothing behind it, so plain language says it can't tell.
  await expect(page.locator(".verify-facts")).toContainText("It passed 2 of 3 tests, with proof attached.");
  await expect(page.locator(".verify-facts")).toContainText("For 1 test, there is no proof attached, so we can't tell.");
  await expect(page.locator(".verify-facts")).not.toContainText("Their policy rates");
  await expect(page.locator(".verify-facts")).toContainText("Some of the proof is private. This page says it is there, but not what it is.");
  await expect(page.locator(".verify-facts li")).toHaveCount(8);
  await expect(page.locator(".fields dt").first()).toHaveText("What was made");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("switch", { name: /Plain language/ })).toBeChecked();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. A real person signed it.");
});

test("a verify link carries a preview image, and the image is served", async ({ page, request }) => {
  await open(page, "/verify/r-1038");
  const image = await page.locator('meta[property="og:image"]').first().getAttribute("content");
  expect(image).toMatch(/\/verify\/r-1038\/opengraph-image/);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Wholesale proposal for Alder Street Grocers/);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  const response = await request.get(new URL(image!).pathname + new URL(image!).search);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/png");
  expect((await response.body()).length).toBeGreaterThan(10000);
});

test("a link's preview judges the link's own fingerprint, the way the page does", async ({ page, request }) => {
  const db = new DatabaseSync("desk-data-test/demo.db", { readOnly: true });
  const stored = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = 'r-1038'").get() as { doc: string }).doc) as Receipt;
  db.close();
  const digest = stored.stamp!.digest;
  const imageOf = async () => (await page.locator('meta[property="og:image"]').first().getAttribute("content"))!;
  const description = () => page.locator('meta[property="og:description"]');

  // The right fingerprint: the preview says who signed it, and its picture is asked for with the same fingerprint.
  await open(page, `/verify/r-1038?fp=${digest}`);
  await expect(description()).toHaveAttribute("content", /^Signed by /);
  const right = new URL(await imageOf());
  expect(right.pathname).toBe("/verify/r-1038/opengraph-image");
  expect(right.searchParams.get("fp")).toBe(digest);
  const rightPicture = await (await request.get(right.pathname + right.search)).body();

  // A fingerprint from something else: the page says no, so the preview's words and picture say no too.
  const other = "ab".repeat(32);
  await open(page, `/verify/r-1038?fp=${other}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. This isn't the receipt you were sent.");
  await expect(description()).toHaveAttribute("content", "No. This isn't the receipt you were sent.");
  await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute("content", "No. This isn't the receipt you were sent.");
  const wrong = new URL(await imageOf());
  expect(wrong.searchParams.get("fp")).toBe(other);
  const response = await request.get(wrong.pathname + wrong.search);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/png");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(Buffer.compare(await response.body(), rightPicture)).not.toBe(0);
  // And the picture with no seal is the same one a changed receipt would get: it draws no fingerprint.
  const facts = ogFacts(redact(stored), "Larkmoor Provisions", { state: "wrong", link: other });
  expect(facts.digest).toBeNull();
  expect(facts.mark).toBeNull();
  expect(facts.noSeal).toBe("Does not match");

  // A link with no fingerprint still unfurls, and its picture is asked for without one.
  await open(page, "/verify/r-1038");
  expect(new URL(await imageOf()).search).toBe("");
});

test("the words on every preview image come only from the redacted receipt", () => {
  const receipts: Receipt[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
  const plain = JSON.parse(readFileSync("data/plain-language.json", "utf8")).receipts;
  const secrets = receipts.flatMap((r) => {
    const out: string[] = [];
    if (!("missing" in r.sources)) for (const s of r.sources) if (s.private) out.push(s.title, s.url ?? "");
    if (!("missing" in r.cost) && r.cost.private) out.push(String(r.cost.total_usd));
    if (r.outcome && !("missing" in r.outcome) && r.outcome.private) {
      out.push(r.outcome.summary ?? "");
      if (plain[r.id]?.outcome) out.push(plain[r.id].outcome);
    }
    return out.filter(Boolean);
  });
  expect(secrets.length).toBeGreaterThan(5);
  for (const receipt of receipts) {
    const words = Object.values(ogFacts(redact(receipt), "Larkmoor Provisions")).filter((v): v is string => typeof v === "string").join(" ");
    for (const secret of secrets) expect(words, `${receipt.id} preview leaks ${secret}`).not.toContain(secret);
  }
});
