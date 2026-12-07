import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test as base, type Page } from "@playwright/test";

export { expect } from "@playwright/test";

/**
 * Every test starts from a freshly loaded Larkmoor. State lives on the server now, so nothing carries
 * over between tests unless this puts it back. The endpoint arrives with the store; until then there's
 * nothing to reset and a missing route is fine.
 */
export const test = base.extend<{ freshDesk: void }>({
  freshDesk: [
    async ({ request }, use) => {
      await request.post("/api/desk/demo/reset", { data: {} }).catch(() => undefined);
      // A fresh install opens on your own empty desk. Most tests are about Larkmoor, so they look at it.
      await request.post("/api/desk/viewing", { data: { viewing: "demo" } }).catch(() => undefined);
      await use();
    },
    { auto: true },
  ],
});

export const SCREENS = [
  { name: "home", path: "/" },
  { name: "receipt-waiting", path: "/receipts/r-1039" },
  { name: "receipt-needs-fix", path: "/receipts/r-1041" },
  { name: "receipt-stamped", path: "/receipts/r-1038" },
  { name: "receipt-over-budget", path: "/receipts/r-1037" },
  { name: "receipt-rebuilt", path: "/receipts/rb-203" },
  { name: "rescue", path: "/rescue" },
  { name: "policy", path: "/policy" },
  { name: "costs", path: "/costs" },
  { name: "history", path: "/history" },
  { name: "setup", path: "/setup" },
  { name: "new-receipt", path: "/receipts/new" },
  { name: "verify-signed", path: "/verify/r-1038" },
  { name: "verify-unsigned", path: "/verify/r-1039" },
] as const;

const PRINTED_KEY = "receipts-printed-v1";

/** Every receipt id in the sample data, live and rebuilt. */
export const EVERY_ID: string[] = [
  ...JSON.parse(readFileSync("data/receipts.json", "utf8")),
  ...JSON.parse(readFileSync("data/rescue.json", "utf8")).receipts,
].map((receipt: { id: string }) => receipt.id);

const quietPages = new WeakSet<Page>();

/**
 * Waits until React has taken over the page, so keyboard and clicks reach real handlers.
 * A receipt prints the first time a browser opens it. Most tests want the receipt at rest, so by
 * default every receipt is marked as already printed. Pass { print: true } to watch the print.
 */
export async function open(page: Page, path: string, options: { print?: boolean } = {}) {
  if (!options.print && !quietPages.has(page)) {
    quietPages.add(page);
    await page.addInitScript(
      ({ key, ids }) => {
        try {
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(ids));
        } catch {
          // Storage refused: the print plays, which the tests tolerate.
        }
      },
      { key: PRINTED_KEY, ids: EVERY_ID },
    );
  }
  await page.goto(path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
}

export function evidence(path: string, content: string) {
  const full = `docs/evidence/${path}`;
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}
