import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { ownServer, type OwnServer } from "./support/own-server";

// Receipts travel with the work: a stamp added below a PDF's last page with a QR code to the verify link, the
// fingerprint in the PDF's own information, and "Check a file" on the verify page, run in the visitor's browser.
const PORT = 3134;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "travel");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

async function signed() {
  const made = await post("/api/desk/receipts", { title: "Café price list", kind: "internal_briefing", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [{ title: "Costs", checked: true, checked_by: "Ada Brennan" }], checks: [{ name: "Margins", result: "passed", by: "Ada Brennan" }], cost: { total_usd: 1 } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  const stamp = await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Ada Brennan", next: { finished: true } });
  const { receipt: done } = (await stamp.json()) as { receipt: { stamp: { digest: string } } };
  return { id: receipt.id, digest: done.stamp.digest };
}

/** A small two-page PDF with words right down to the bottom edge, made here. */
async function aPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const words of ["Page one", "Page two, with a footer at the very bottom"]) {
    const page = doc.addPage([595, 842]);
    page.drawText(words, { x: 40, y: 800, size: 14, font });
    page.drawText("Footer text", { x: 40, y: 4, size: 8, font });
  }
  return Buffer.from(await doc.save());
}

test("a signed receipt stamps a PDF in new room below its last page, with its fingerprint inside", async () => {
  const { id, digest } = await signed();
  const reply = await post(`/api/desk/receipts/${id}/stamp-pdf`, { name: "price-list.pdf", base64: (await aPdf()).toString("base64") });
  expect(reply.status).toBe(200);
  const { base64, name, sha256 } = (await reply.json()) as { base64: string; name: string; sha256: string };
  expect(name).toBe("price-list-stamped.pdf");
  expect(sha256).toMatch(/^[a-f0-9]{64}$/);
  const stamped = await PDFDocument.load(Buffer.from(base64, "base64"));
  expect(stamped.getPageCount()).toBe(2);
  expect(stamped.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
  // The last page grows by the band; its own content moved up into the same place relative to its top.
  expect(stamped.getPage(1).getSize()).toEqual({ width: 595, height: 842 + 96 });
  const raw = Buffer.from(base64, "base64").toString("latin1");
  expect(raw).toContain(`/ReceiptsId (${id})`);
  expect(raw).toContain(`/ReceiptsFingerprint (${digest})`);
  expect(raw).toContain(`/ReceiptsVerify (http://localhost:3000/verify/${id}?fp=${digest})`);

  // Only signed work, and only PDFs.
  const open = await post("/api/desk/receipts", { title: "Draft", kind: "internal_briefing", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 1 } });
  const { receipt: draft } = (await open.json()) as { receipt: { id: string } };
  expect((await post(`/api/desk/receipts/${draft.id}/stamp-pdf`, { name: "x.pdf", base64: (await aPdf()).toString("base64") })).status).toBe(409);
  const notPdf = await post(`/api/desk/receipts/${id}/stamp-pdf`, { name: "x.pdf", base64: Buffer.from("hello").toString("base64") });
  expect(notPdf.status).toBe(422);
  expect(server.outsideCalls()).toBe("");
});

test("on the desk: stamp a PDF, copy an email footer or badge, and see who the link opens for", async ({ page }) => {
  const { id, digest } = await signed();
  await go(page, `/receipts/${id}`);
  await page.getByRole("button", { name: "Stamp it onto a PDF or an email" }).click();
  const panel = page.getByTestId("travel-panel");
  await expect(panel.getByTestId("travel-link-note")).toHaveText(`Nobody else can open this link yet. The QR code and the link would open http://localhost:3000/verify/${id}?fp=${digest}, which only works on this computer. Turn on sharing in Setup first, or host Inkfast, before you send a stamped file.`);
  await expect(panel.getByTestId("travel-outside-note")).toHaveText("People outside your office can't open this link or its QR code: it points at this computer, or at the share door on your network, over plain HTTP. Verify links hosted on the web aren't built yet.");
  // With sharing off, stamping is a choice made on purpose.
  await expect(panel.locator('input[type="file"]')).toBeDisabled();
  await panel.getByRole("checkbox", { name: "Stamp anyway, for my own records" }).check();
  await panel.locator('input[type="file"]').setInputFiles({ name: "price-list.pdf", mimeType: "application/pdf", buffer: await aPdf() });
  await expect(panel.getByTestId("travel-status")).toHaveText("Stamped. price-list-stamped.pdf is ready.");
  await expect(panel.getByTestId("travel-download")).toHaveAttribute("download", "price-list-stamped.pdf");
  await expect(panel.getByTestId("travel-footer")).toContainText(`Café price list: signed with Inkfast by Ada Brennan on`);
  await expect(panel.getByTestId("travel-badge")).toContainText(`[Signed with Inkfast: Ada Brennan,`);
  await expect(panel.getByTestId("travel-badge")).toContainText(`](http://localhost:3000/verify/${id}?fp=${digest})`);
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("onto a PDF, price-list-stamped.pdf. Only the stamped copy's fingerprint was kept.");
});

test("Check a file says whether a PDF is the very one stamped, changed since, or not stamped for this receipt", async ({ page }) => {
  const { id, digest } = await signed();
  const reply = await post(`/api/desk/receipts/${id}/stamp-pdf`, { name: "price-list.pdf", base64: (await aPdf()).toString("base64") });
  const stamped = Buffer.from(((await reply.json()) as { base64: string }).base64, "base64");
  await go(page, `/verify/${id}?fp=${digest}`);
  const input = page.getByTestId("check-file-input");
  const result = page.getByTestId("check-file-result");
  await input.setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: stamped });
  await expect(result).toHaveText("Matches. This file matches this receipt. It's the PDF Fernhill Bakery stamped, unchanged. Nothing was uploaded: the check ran in this browser.");
  await input.setInputFiles({ name: "b.pdf", mimeType: "application/pdf", buffer: Buffer.concat([stamped, Buffer.from("\n% one extra line\n")]) });
  await expect(result).toContainText("This file was changed after it was stamped.");
  await input.setInputFiles({ name: "c.pdf", mimeType: "application/pdf", buffer: await aPdf() });
  await expect(result).toContainText("This file doesn't carry an Inkfast stamp for this receipt");
  // Nothing about the file went to the server.
  expect(server.outsideCalls()).toBe("");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the stamp panel and Check a file pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const { id, digest } = await signed();
    await post(`/api/desk/receipts/${id}/stamp-pdf`, { name: "price-list.pdf", base64: (await aPdf()).toString("base64") });
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    for (const path of [`/receipts/${id}`, `/verify/${id}?fp=${digest}`]) {
      await go(page, path);
      if (path.startsWith("/receipts")) await page.getByRole("button", { name: "Stamp it onto a PDF or an email" }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => v.id), path).toEqual([]);
    }
    await context.close();
  });
}
