import { DatabaseSync } from "node:sqlite";
import { withdrawReceipt } from "../src/engine/desk";
import { expect, test } from "./helpers";

// The same promises, in Firefox and WebKit: a verify link works in whatever browser someone opens it in.
const ID = "r-1038";

const digest = () => {
  const db = new DatabaseSync("desk-data-test/demo.db", { readOnly: true });
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = ?").get(ID) as { doc: string }).doc);
  db.close();
  return doc.stamp.digest as string;
};

const verdict = (page: import("@playwright/test").Page) => page.getByRole("heading", { level: 1 });

test("a signed receipt rechecks, shows its seal and holds to the light", async ({ page }) => {
  await page.goto(`/verify/${ID}?fp=${digest()}`, { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
  await expect(page.locator(".verify-facts")).toContainText("Nothing has changed since it was signed");
  await expect(page.getByTestId("seal")).toBeVisible();
  const hold = page.getByTestId("hold");
  await hold.focus();
  await page.keyboard.press("Enter");
  await expect(hold).toHaveAttribute("aria-pressed", "true");
});

test("private details are gone, and an unsigned receipt says so", async ({ page }) => {
  await page.goto(`/verify/${ID}`, { waitUntil: "networkidle" });
  await expect(page.locator('[data-field="cost"]')).toContainText("Hidden by Larkmoor Provisions");
  await page.goto("/verify/r-1039", { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("Not yet. Nobody has signed it.");
});

test("a link that doesn't match is refused, and a changed receipt fails", async ({ page }) => {
  await page.goto(`/verify/${ID}?fp=${"ab".repeat(32)}`, { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");

  const db = new DatabaseSync("desk-data-test/demo.db");
  db.exec("DROP TRIGGER IF EXISTS stamped_never_changes");
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = ?").get(ID) as { doc: string }).doc);
  doc.cost.total_usd = 1;
  db.prepare("UPDATE receipts SET doc = ? WHERE id = ?").run(JSON.stringify(doc), ID);
  db.close();

  await page.goto(`/verify/${ID}`, { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("No. This receipt changed after it was signed.");
  await expect(page.locator(".broken-seal")).toBeVisible();
});

test("a link already sent says no once the signed work is withdrawn", async ({ page }) => {
  const link = `/verify/${ID}?fp=${digest()}`;
  await page.goto(link, { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("Yes. A named person signed it.");

  const db = new DatabaseSync("desk-data-test/demo.db");
  withdrawReceipt(db, ID, { reason: "The wholesale prices were last year's.", by: "Priya Raman" });
  db.close();

  await page.goto(link, { waitUntil: "networkidle" });
  await expect(verdict(page)).toHaveText("No. This work was withdrawn.");
  await expect(page.locator(".verify-facts")).toContainText("Their reason: The wholesale prices were last year's.");
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await expect(page.getByTestId("hold")).toHaveCount(0);
});

test("the fonts come from this site and the preview image is served", async ({ page, request }) => {
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost:3100") && !r.url().startsWith("data:")) outside.push(r.url());
  });
  await page.goto(`/verify/${ID}`, { waitUntil: "networkidle" });
  expect(outside).toEqual([]);
  expect((await request.get(`/verify/${ID}/opengraph-image`)).status()).toBe(200);
});
