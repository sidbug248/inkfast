import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { ownServer, type OwnServer } from "./support/own-server";

// The ground moved: a source that's a file on this computer is fingerprinted when its receipt is signed, and a
// later change is said plainly, dated, on the receipt, Home, History and the verify page. Signed work never changes.
const PORT = 3133;
let server: OwnServer;
let url = "";
let site: Server | null = null;
let page404 = false;
let body = "first version";

test.beforeEach(async () => {
  site = createServer((_request, response) => {
    response.statusCode = page404 ? 404 : 200;
    response.end(body);
  });
  await new Promise<void>((done) => site!.listen(0, "127.0.0.1", () => done()));
  const sitePort = (site.address() as { port: number }).port;
  server = await ownServer(PORT, "sources", { INKFAST_SOURCE_WATCH_SECONDS: "0", INKFAST_LINK_CHECK_TEST_HOST: `127.0.0.1:${sitePort}` });
  url = server.url;
  await post("/api/desk/setup", { company: { name: "Fernhill Bakery", time_zone: "America/New_York" } });
  await post("/api/desk/setup", { person: { name: "Ada Brennan", role: "Owner", can_sign: true } });
});
test.afterEach(async () => {
  await server.stop();
  site?.close();
  body = "first version";
  page404 = false;
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const go = (page: Page, path: string) => page.goto(`${url}${path}`, { waitUntil: "networkidle" });

/** A source file of its own, in this test's folder, and a signed receipt that names it by its full path. */
async function signedWithFile(text = "Week 46 flour sales: 1,240 kg") {
  const folder = resolve(server.folder, "files");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "flour-sales.csv");
  writeFileSync(path, text);
  const made = await post("/api/desk/receipts", {
    title: "Weekly flour order",
    kind: "internal_briefing",
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "flour-sales.csv", local: { path }, checked: true, checked_by: "Ada Brennan" }],
    checks: [{ name: "Totals match the till", result: "passed", by: "Ada Brennan" }],
    cost: { total_usd: 1 },
  });
  expect(made.status).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  const stamp = await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Ada Brennan", next: { finished: true } });
  expect(stamp.status).toBe(200);
  const { receipt: signed } = (await stamp.json()) as { receipt: { stamp: { digest: string }; sources: { local: { sha256: string; path: string } }[] } };
  expect(signed.sources[0].local.sha256).toMatch(/^[a-f0-9]{64}$/);
  return { id: receipt.id, digest: signed.stamp.digest, path };
}

test("a source file is fingerprinted at signing, its path never reaches a verify link, and a later change is said everywhere", async ({ page }) => {
  const { id, digest, path } = await signedWithFile();
  await go(page, `/receipts/${id}`);
  await expect(page.locator('[data-field="sources"]')).toContainText(`A file on this computer: ${path}. Its fingerprint was taken when this was signed, and Inkfast watches it.`);
  await go(page, `/verify/${id}?fp=${digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Yes. A named person signed it.");
  await expect(page.locator('[data-field="sources"]')).toContainText("A file on Fernhill Bakery's computer. Its fingerprint was taken when this was signed.");
  const html = await (await fetch(`${url}/verify/${id}`)).text();
  expect(html).not.toContain("flour-sales.csv\\\\");
  expect(html).not.toContain(server.folder.replace(/\\/g, "\\\\"));
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(JSON.stringify(proof)).not.toContain("files");
  expect(checkProof(proof, digest)).toEqual([]);

  // The file changes on this computer. The next look notices, once, and adds a dated note chained to the seal.
  writeFileSync(path, "Week 46 flour sales: 1,420 kg");
  await go(page, `/verify/${id}?fp=${digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Signed against a source that has since changed.");
  await expect(page.locator(".verify-facts")).toContainText(/flour-sales\.csv changed on Fernhill Bakery's computer after this was signed\. Inkfast noticed on \w{3} \d+, \d{4} at \d+:\d{2} [AP]M\. Ask Fernhill Bakery whether the work still stands\./);
  // It doesn't also say nothing changed: the receipt didn't, the file did.
  await expect(page.locator(".verify-facts")).toContainText("Rechecked just now. The receipt itself hasn't changed since it was signed, including the 1 private detail hidden here. A source it was based on has, below.");
  await expect(page.locator(".verify-facts")).not.toContainText("Updates marked added later");
  await go(page, `/verify/${id}?fp=${digest}`);
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("source-changed")).toHaveCount(1);
  await expect(page.getByTestId("source-changed")).toContainText("flour-sales.csv changed on this computer after this was signed.");
  await expect(page.getByTestId("source-changed")).toContainText("The receipt as signed hasn't changed; the file it rests on has.");
  await expect(page.getByTestId("moved-next")).toContainText("Ada Brennan signed it, so Ada Brennan decides whether it still stands. If it doesn't, withdraw it and make its replacement.");
  // What was signed still checks, inside and out.
  const after = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(after.rechecked.ok).toBe(true);
  expect(checkProof(after, digest)).toEqual([]);
  await go(page, "/");
  await expect(page.getByTestId("moved-line")).toHaveText("One signed receipt has a source that changed after signing. The note on it says which.");
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("Inkfast noticed that \u201Cflour-sales.csv\u201D, a file on this computer, changed after \u201CWeekly flour order\u201D was signed.");

  // Gone altogether is a change too, said as such.
  rmSync(path);
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("source-changed")).toHaveCount(2);
  await expect(page.getByTestId("source-changed").last()).toContainText("flour-sales.csv can't be found on this computer any more.");
  expect(server.outsideCalls()).toBe("");
});

test("a web page that's different when someone checks it after signing gets the same note, and the verify page stops saying yes", async ({ page }) => {
  const sitePort = (site!.address() as { port: number }).port;
  const made = await post("/api/desk/receipts", { title: "Rye price list", kind: "internal_briefing", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [{ title: "Mill prices", url: `http://127.0.0.1:${sitePort}/mill`, checked: true, checked_by: "Ada Brennan" }], checks: [], cost: { total_usd: 1 } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  const id = receipt.id;
  // Checked once before signing, so there's a page to compare with.
  expect((await post(`/api/desk/receipts/${id}/check-link`, { source: 0 })).status).toBe(200);
  const stamp = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Ada Brennan", next: { finished: true } });
  const { receipt: signed } = (await stamp.json()) as { receipt: { stamp: { digest: string } } };
  await go(page, `/verify/${id}?fp=${signed.stamp.digest}`);
  await expect(page.locator("#verify-answer")).not.toHaveText(/since changed/);

  // The same page again: nothing to say.
  await go(page, `/receipts/${id}`);
  const link = page.locator('[data-field="sources"] li').first();
  await link.getByRole("button", { name: "Check this link now" }).click();
  await expect(link.getByTestId("link-check-result")).toContainText("It's the same as when it was last checked");
  await expect(page.getByTestId("source-changed")).toHaveCount(0);

  // The page changes. Pressing the button says so, once, on the receipt and the verify page.
  body = "second version";
  await link.getByRole("button", { name: "Check this link now" }).click();
  await expect(link.getByTestId("link-check-result")).toContainText("It's different from when it was last checked");
  await expect(link.getByTestId("link-check-result")).toContainText("It was signed before this, so the receipt now says a source changed after signing.");
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("source-changed")).toHaveCount(1);
  await expect(page.getByTestId("source-changed")).toContainText(/Mill prices, a web page, is different from when it was checked on \w{3} \d+, \d{4}\. Someone checked the link on .*, after this was signed\. The receipt as signed hasn't changed; the page it rests on has\./);
  await go(page, `/verify/${id}?fp=${signed.stamp.digest}`);
  await expect(page.locator("#verify-answer")).toHaveText("Signed against a source that has since changed.");
  await expect(page.locator(".verify-facts")).toContainText("Mill prices, a web page, is different from when it was checked on");
  await expect(page.locator(".verify-facts")).toContainText("Ask Fernhill Bakery whether the work still stands.");
  await page.getByRole("switch", { name: "Plain language" }).check();
  await expect(page.locator("#verify-answer")).toHaveText("Signed, but what it was based on has changed since.");
  await page.getByRole("switch", { name: "Plain language" }).uncheck();

  // Checking the changed page again adds nothing. A page that's gone is a change too.
  expect(((await (await post(`/api/desk/receipts/${id}/check-link`, { source: 0 })).json()) as { words: string }).words).not.toContain("now says a source changed");
  page404 = true;
  expect(((await (await post(`/api/desk/receipts/${id}/check-link`, { source: 0 })).json()) as { words: string }).words).toContain("now says a source changed");
  await go(page, `/receipts/${id}`);
  await expect(page.getByTestId("source-changed")).toHaveCount(2);
  await expect(page.getByTestId("source-changed").last()).toContainText("Mill prices, a web page, is gone.");
  // What was signed still checks: the notes chain on.
  const proof = await (await fetch(`${url}/verify/${id}/proof.json`)).json();
  expect(proof.rechecked.ok).toBe(true);
  expect(checkProof(proof, signed.stamp.digest)).toEqual([]);
  await go(page, "/history");
  await expect(page.locator(".history-roll")).toContainText("A link check found that “Mill prices”, a web page, is different now, after “Rye price list” was signed.");
});

test("a path typed as a source on the form becomes a file on this computer", async ({ page }) => {
  const path = join(resolve(server.folder), "files", "rye-costs.xlsx");
  await go(page, "/receipts/new");
  await page.locator("#d-title").fill("Rye loaf costing");
  await page.locator("#d-kind").selectOption("internal_briefing");
  await page.locator('[id^="d-source-"]').first().fill(path);
  await page.getByRole("button", { name: "Save this receipt" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  await expect(page.locator('[data-field="sources"]')).toContainText("rye-costs.xlsx");
  await expect(page.locator('[data-field="sources"]')).toContainText(`A file on this computer: ${path}. Inkfast takes its fingerprint when this is signed, and watches it after.`);
});

test("a web link is fetched only when a person presses the button, and never on a private network", async ({ page }) => {
  const sitePort = (site!.address() as { port: number }).port;
  const made = await post("/api/desk/receipts", { title: "Competitor prices", kind: "internal_briefing", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [{ title: "Price page", url: `http://127.0.0.1:${sitePort}/prices`, checked: false }, { title: "Router", url: "http://192.168.1.1/admin", checked: false }], checks: [], cost: { total_usd: 1 } });
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  await go(page, `/receipts/${receipt.id}`);
  const first = page.locator('[data-field="sources"] li').first();
  await expect(first).toContainText("Pressing it goes online to 127.0.0.1, once. Nothing else on this desk does.");
  await first.getByRole("button", { name: "Check this link now" }).click();
  await expect(first.getByTestId("link-check-result")).toHaveText("Fetched just now. This is the first check of this link, so the next check will say whether it changed.");
  await first.getByRole("button", { name: "Check this link now" }).click();
  await expect(first.getByTestId("link-check-result")).toContainText("It's the same as when it was last checked");
  body = "second version";
  await first.getByRole("button", { name: "Check this link now" }).click();
  await expect(first.getByTestId("link-check-result")).toContainText("It's different from when it was last checked");
  const router = page.locator('[data-field="sources"] li').nth(1);
  await router.getByRole("button", { name: "Check this link now" }).click();
  await expect(router.getByTestId("link-check-result")).toHaveText("192.168.1.1 is on a private network, so Inkfast won't fetch it. Nothing was fetched.");
  for (const where of ["http://10.0.0.5/x", "http://localhost:3133/setup", "http://[::1]/x", "file:///C:/Windows/win.ini"]) {
    const sneaky = await post("/api/desk/receipts", { title: "Sneaky", kind: "internal_briefing", made_by: { name: "Ada Brennan" }, made_with: [{ tool: "Claude" }], sources: [{ title: "x", url: where, checked: false }], checks: [], cost: { total_usd: 1 } });
    if (sneaky.status !== 200) continue;
    const { receipt: s } = (await sneaky.json()) as { receipt: { id: string } };
    const reply = await post(`/api/desk/receipts/${s.id}/check-link`, { source: 0 });
    expect(reply.status, where).toBe(422);
  }
  // Larkmoor's links are made up, so the sample never offers to fetch them.
  await post("/api/desk/viewing", { viewing: "demo" });
  await go(page, "/receipts/r-1038");
  await expect(page.getByRole("button", { name: "Check this link now" })).toHaveCount(0);
  expect(server.outsideCalls()).toBe("");
});

test("a file on another computer is opened only after a yes on the form, and a no signs it unread", async ({ page }) => {
  // A made-up host. The test only ever answers no, so nothing is opened over the network.
  const path = "\\\\files.invalid\\bakery\\flour-sales.csv";
  const made = await post("/api/desk/receipts", {
    title: "Weekly flour order",
    kind: "internal_briefing",
    made_by: { name: "Ada Brennan" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "flour-sales.csv", local: { path }, checked: true, checked_by: "Ada Brennan" }],
    checks: [{ name: "Totals match the till", result: "passed", by: "Ada Brennan" }],
    cost: { total_usd: 1 },
  });
  expect(made.status, await made.clone().text()).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  await go(page, `/receipts/${receipt.id}`);
  const question = page.getByTestId("network-files");
  await expect(question.locator("legend")).toHaveText("Open a file on another computer?");
  await expect(question).toContainText(`“flour-sales.csv” is a file on another computer: ${path}. To fingerprint it, Inkfast has to open it over the network, and Windows sends that computer your sign-in when it does. Only say yes if you trust that computer.`);
  await page.locator('input[name="next-choice"]').last().check();
  await page.locator("[data-approve]").click();
  await expect(page.locator("#network-files-error")).toHaveText("Choose whether Inkfast may open the file on another computer.");
  await expect(question.getByRole("radio").first()).toBeFocused();
  await question.getByRole("radio", { name: /No, sign without opening it/ }).check();
  await page.locator("[data-approve]").click();
  await expect(page.getByTestId("seal")).toBeVisible();
  await go(page, `/receipts/${receipt.id}`);
  await expect(page.locator('[data-field="sources"]')).toContainText("The signer chose not to open it over the network, so it has no fingerprint and a change to it can't be noticed.");
  await go(page, `/verify/${receipt.id}`);
  await expect(page.locator('[data-field="sources"]')).toContainText("It was signed without being opened, so it has no fingerprint.");
  await expect(page.locator("body")).not.toContainText("files.invalid");
  expect(server.outsideCalls()).toBe("");
});
