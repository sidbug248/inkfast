import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";

// A link copied from the desk pins the chain of things added after signing. If the last of them, a withdrawal, is
// taken off the desk's file by hand, that link says No, while a link with only the fingerprint can't tell.
const PORT = 3141;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "chain-pin");
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

test("a withdrawal taken off the end of the chain is caught by a link that pins the chain", async ({ page }) => {
  const made = await post("/api/desk/receipts", {
    title: "Weekly flour order",
    kind: "internal_briefing",
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Till report", checked: true, checked_by: "Ada Brennan" }],
    checks: [],
    cost: { total_usd: 1 },
  });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  const { id } = receipt;
  expect((await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true } })).status).toBe(200);
  expect((await post(`/api/desk/receipts/${id}/withdraw`, { reason: "The order changed.", by: "Ada Brennan" })).status).toBe(200);

  await go(page, `/receipts/${id}`);
  const link = (await page.getByRole("link", { name: "Open the verify page" }).getAttribute("href"))!;
  expect(link).toMatch(new RegExp(`^/verify/${id}\\?fp=[a-f0-9]{64}&n=1&head=[a-f0-9]{64}$`));
  const onlyFingerprint = link.replace(/&n=.*$/, "");
  await go(page, link);
  await expect(page.locator("#verify-answer")).toHaveText("No. This work was withdrawn.");

  // Someone with the desk's file takes the guard off and drops the withdrawal.
  const db = new DatabaseSync(join(server.folder, "desk.db"));
  db.exec("DROP TRIGGER addenda_never_go");
  db.prepare("DELETE FROM addenda WHERE receipt_id = ?").run(id);
  db.close();

  await go(page, onlyFingerprint);
  // The known limit: the fingerprint alone still matches what was signed, so it reads as signed, not as No.
  await expect(page.locator("#verify-answer")).toHaveText("Signed, but nobody recorded any checks.");
  await go(page, link);
  await expect(page.locator("#verify-answer")).toHaveText("No. This receipt changed after it was signed.");
  await expect(page.locator("body")).toContainText("something added after it was signed, which is now missing");
});
