import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";
import { csvBody, pilotBody } from "./support/pilot";

const MENDED_LOG = `Date,What was made,Kind of work,Sources,Cost
2026-08-04,Prompt set for invoice coding,Internal analysis,Chart of accounts,340
2026-08-18,First 200 coded invoices,Internal analysis,July invoice batch,1250
`;

// The rescue report on a real pilot: start it, give weeks away, set it aside, and two pilots in a list.
const PORT = 3131;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "rescue-report");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function setUpDesk() {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } });
}

async function bringIn(over: Parameters<typeof pilotBody>[0] = {}) {
  const reply = await post("/api/desk/rescues", pilotBody(over));
  expect(reply.status).toBe(200);
  return ((await reply.json()) as { rescue: { id: string; receipts: string[] } }).rescue;
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const scan = async (page: Page, what: string) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${what}: ${v.id}`)).toEqual([]);
};

/** What the desk's history says happened, read straight from the test server's own file. */
const events = (type: string) => {
  const db = new DatabaseSync(join(server.folder, "desk.db"), { readOnly: true });
  const rows = db.prepare("SELECT actor, detail FROM events WHERE type = ? ORDER BY seq").all(type) as { actor: string; detail: string }[];
  db.close();
  return rows.map((row) => ({ actor: row.actor, detail: JSON.parse(row.detail) }));
};

test("one pilot opens straight to its report, with real numbers and nothing counted as zero", async ({ page }) => {
  await setUpDesk();
  await bringIn();
  await go(page, "/rescue");
  await expect(page.getByText("Can the Invoice Coding Assistant pilot be saved?")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in seven places.");
  await expect(page.locator(".rescue-because").first()).toHaveText(/^It went quiet \d+ days ago, after spending \$4,420 against a \$3,000 budget\. Nobody signed any of its five pieces of work\.$/);
  await expect(page.getByTestId("plan-draft")).toContainText("Draft. The dates are set when someone starts the rescue.");
  // Before it starts, the missing owner is open, and the screen says what mends it.
  await expect(page.locator(".rescue-next")).toContainText("Start the rescue. That makes Dana Okafor, who leads it, its owner.");
  await expect(page.getByTestId("fixed-count")).toHaveCount(0);
  // Every fix says where it gets done, and the plan says what it is and isn't.
  await expect(page.getByTestId("where-tier")).toHaveText("Where: On the review step, when you bring the pilot in again. It asks what each of the log's words means.");
  await expect(page.locator("[data-testid^='where-']")).toHaveCount(7);
  await expect(page.getByTestId("plan-note")).toContainText("This is a plan to follow. Inkfast doesn't tick weeks off");
  await expect(page.locator(".week-fixes li").first()).toContainText("Where: Here. Press Start the rescue, at the top of this page.");
  // The go or no-go isn't offered before the rescue has started.
  await expect(page.getByRole("link", { name: "Write the go or no-go" })).toHaveCount(0);
  // One pilot opens straight to its report, so the way to bring in another is on the report.
  await expect(page.getByRole("link", { name: "Bring in another pilot" })).toHaveAttribute("href", "/rescue/new");
  // The paper is crumpled, with a hole for each break and no patches yet.
  await expect(page.getByTestId("pilot")).toHaveClass(/paper--crumpled/);
  await expect(page.locator(".row--hole")).toHaveCount(7);
  await expect(page.locator(".patch")).toHaveCount(0);
  // A missing cost says so, and the totals say how many pieces they come from.
  const status = page.getByRole("link", { name: "Status update for the CFO" }).locator("..");
  await expect(status.locator(".line-status")).toHaveText("Not recorded");
  await expect(page.getByRole("list", { name: "Totals" }).or(page.locator("dl.totals"))).toContainText("On the pilot log, from 4 of 5 pieces");
  await expect(page.locator("dl.totals")).toContainText("$4,180");
  await expect(page.locator("dl.totals")).toContainText("Not tied to any piece of work");
  await expect(page.locator("dl.totals")).toContainText("$240");
  expect(await page.locator("body").innerText()).not.toMatch(/\$0(?![\d,.])|\$0\.00/);
  // Each break links to the receipt that shows it.
  await page.getByRole("link", { name: "See the receipt for this break, Last run" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Last run");
});

test("starting the rescue fixes the dates, gives every week to the lead, and is logged", async ({ page }) => {
  await setUpDesk();
  const { id } = await bringIn();
  await go(page, `/rescue/${id}`);
  await page.getByLabel("Who is starting it?").selectOption("Sam Ortiz");
  await page.getByRole("button", { name: "Start the rescue" }).focus();
  await page.keyboard.press("Enter");
  const result = page.getByTestId("rescue-result");
  await expect(result).toHaveText(/^Rescue started\. Dana Okafor owns it, and week 1 runs \w{3} \d+ to \w{3} \d+\.$/);
  await expect(result).toBeFocused();
  await expect(page.getByTestId("pilot")).toHaveClass(/paper--rescued/);
  await expect(page.locator(".patch")).toHaveCount(7);
  await expect(page.locator(".patch").first()).toHaveText("Fix, Week 1: Dana Okafor owns this rescue.");
  // The screen says which: the missing owner is fixed, and what happens next has moved on.
  await expect(page.getByTestId("fixed-owner")).toHaveText(/^Fixed on \w{3} \d+\. Dana Okafor owns this rescue\.$/);
  await expect(page.getByTestId("fixed-count")).toHaveText("1 of 7 fixed so far.");
  await expect(page.locator(".rescue-next")).toContainText("Find the sources for two pieces of work, or write them down again.");
  await expect(page.locator(".rescue-next")).not.toContainText("Start the rescue");
  await expect(page.getByText("Started by Sam Ortiz on")).toBeVisible();
  await expect(page.getByTestId("plan-draft")).toHaveCount(0);
  expect(events("rescue_started")).toEqual([{ actor: "Sam Ortiz", detail: { rescue: id, week1: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), owner: "Dana Okafor" } }]);

  // A week can go to someone else, and the history says so.
  await page.getByLabel("Week 3 owner").selectOption("Sam Ortiz");
  await expect(page.getByTestId("rescue-result")).toHaveText("Week 3 now belongs to Sam Ortiz.");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByLabel("Week 3 owner")).toHaveValue("Sam Ortiz");
  // The history says who the week went from and to. Nobody was asked who changed it, so it names no one for that.
  expect(events("rescue_owner_changed")).toEqual([{ actor: null, detail: { rescue: id, week: 3, from: "Dana Okafor", to: "Sam Ortiz" } }]);
  // And it can't be started twice.
  const again = await post(`/api/desk/rescues/${id}/start`, { by: "Dana Okafor" });
  expect(again.status).toBe(409);
});

test("starting with reduced motion lays the patches on without smoothing", async ({ browser }) => {
  await setUpDesk();
  const { id } = await bringIn();
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await go(page, `/rescue/${id}`);
  await page.getByRole("button", { name: "Start the rescue" }).click();
  await expect(page.getByTestId("rescue-result")).toHaveText(/^Rescue started\./);
  await expect(page.locator(".patch")).toHaveCount(7);
  await context.close();
});

test("an owner comes only from your people", async () => {
  await setUpDesk();
  const { id } = await bringIn();
  expect((await post(`/api/desk/rescues/${id}/start`, { by: "Jordan Lee" })).status).toBe(422);
  expect((await post(`/api/desk/rescues/${id}/owner`, { week: 2, owner: "Dana Okafor" })).status).toBe(409);
  await post(`/api/desk/rescues/${id}/start`, { by: "Dana Okafor" });
  const stranger = await post(`/api/desk/rescues/${id}/owner`, { week: 2, owner: "Jordan Lee" });
  expect(stranger.status).toBe(422);
  expect(((await stranger.json()) as { error: string }).error).toBe("Pick who owns this week from your people.");
  expect((await post(`/api/desk/rescues/${id}/owner`, { week: 5, owner: "Sam Ortiz" })).status).toBe(422);
});

test("setting a rescue aside keeps everything, and it leaves the list", async ({ page }) => {
  await setUpDesk();
  const { id, receipts } = await bringIn();
  await go(page, `/rescue/${id}`);
  await page.getByRole("button", { name: "Set this rescue aside" }).click();
  await expect(page.getByLabel("Why set it aside?")).toBeFocused();
  await page.getByRole("button", { name: "Set it aside" }).click();
  await expect(page.getByText("Say why it's being set aside.")).toBeVisible();
  await page.getByLabel("Why set it aside?").fill("Brought in the wrong spend sheet. Bringing it in again.");
  await page.getByRole("button", { name: "Set it aside" }).click();
  await expect(page).toHaveURL(`${url}/rescue?aside=${id}`);
  // The screen says it worked, and where the rescue went.
  await expect(page.getByTestId("aside-done")).toHaveText("Invoice Coding Assistant was set aside. It's listed under Set aside, with your reason. No other pilot is on your desk. Go to Set aside");
  // It hasn't vanished: the door says so, and lists it with who, when and why.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("None right now. One was set aside.");
  await expect(page.getByTestId("set-aside")).toContainText(/Invoice Coding Assistant\. Set aside by Dana Okafor on \w{3} \d+, \d{4}\. Why: Brought in the wrong spend sheet\. Bringing it in again\./);
  // The list reads as sentences, beside the headline: wide enough for its words, and not underneath the answer.
  const asideBox = (await page.getByTestId("set-aside").boundingBox())!;
  const answerBox = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  expect(asideBox.x).toBeGreaterThan(answerBox.x + answerBox.width - 1);
  const lineBox = (await page.getByTestId("set-aside").locator("li").boundingBox())!;
  expect(lineBox.width).toBeGreaterThan(300);
  expect(lineBox.height).toBeLessThan(120);
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  expect(events("rescue_set_aside")).toEqual([{ actor: "Dana Okafor", detail: { rescue: id, reason: "Brought in the wrong spend sheet. Bringing it in again." } }]);
  // Nothing was deleted: the rebuilt receipts are still there, and the rescue stays set aside.
  await go(page, `/receipts/${receipts[0]}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prompt set for invoice coding");
  // The receipt says its rescue was set aside, and leads back to the report, which still opens.
  await expect(page.getByTestId("rescue-aside")).toContainText("was set aside by Dana Okafor");
  await expect(page.getByTestId("rescue-aside")).toContainText("Their reason: Brought in the wrong spend sheet. Bringing it in again. Nothing was deleted, so this receipt is still here, and so is the report.");
  await expect(page.getByRole("link", { name: "See the four-week plan" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the rescue report" })).toHaveAttribute("href", `/rescue/${id}`);
  expect((await post(`/api/desk/rescues/${id}/start`, { by: "Dana Okafor" })).status).toBe(409);
  // The set-aside rescue opens from the list, read-only: it says who, when and why, and offers nothing to press.
  await go(page, "/rescue");
  await page.getByTestId("set-aside").getByRole("link", { name: "Invoice Coding Assistant" }).click();
  await expect(page).toHaveURL(`${url}/rescue/${id}`);
  await expect(page.getByTestId("aside-banner")).toContainText(/Dana Okafor set this rescue aside on \w{3} \d+, \d{4}\./);
  await expect(page.getByTestId("aside-banner")).toContainText("Why: Brought in the wrong spend sheet. Bringing it in again.");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in seven places.");
  for (const name of ["Start the rescue", "Set this rescue aside"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Write the go or no-go" })).toHaveCount(0);
  await expect(page.getByRole("combobox")).toHaveCount(0);
  // What it says still fits a report that's finished: no "press Start" with no button, and no dates that were never set.
  await expect(page.getByText("Press Start the rescue")).toHaveCount(0);
  await expect(page.getByTestId("where-owner")).toHaveCount(0);
  await expect(page.getByTestId("plan-draft")).toHaveCount(0);
  await expect(page.locator(".week-plan")).toContainText("Dana Okafor would have owned this week.");
  await expect(page.getByRole("link", { name: "Prompt set for invoice coding", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Pilot rescue" })).toHaveAttribute("href", "/rescue");
});

test("a corrected log is brought in again on the same rescue, which keeps its start and its owners", async ({ page }) => {
  await setUpDesk();
  const { id, receipts: first } = await bringIn();
  await post(`/api/desk/rescues/${id}/start`, { by: "Dana Okafor" });
  await post(`/api/desk/rescues/${id}/owner`, { week: 3, owner: "Sam Ortiz" });
  await go(page, `/rescue/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in seven places.");
  const started = await page.getByText(/^Started by Dana Okafor on/).innerText();
  await expect(page.getByTestId("plan-note")).toContainText("The rescue keeps its start date and its week owners");
  // The way in is on the report, and it starts from what step 1 was told last time.
  await page.getByRole("link", { name: "Bring this pilot in again" }).first().click();
  await expect(page).toHaveURL(`${url}/rescue/new?again=${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bringing this pilot in again?");
  await expect(page.getByTestId("again-note")).toContainText("This updates the same rescue. Its start date and week owners stay");
  await expect(page.getByLabel("What was it called?")).toHaveValue("Invoice Coding Assistant");
  await expect(page.locator("#p-budget")).toHaveValue("3000");
  await expect(page.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", `/rescue/${id}`);

  // The same pilot, with every piece's sources written down this time. Sent the way the screen sends it.
  const again = await post("/api/desk/rescues", { ...pilotBody({ csvs: [csvBody("pilot-log.csv", MENDED_LOG)], files: [] }), again: id });
  expect(again.status).toBe(200);
  const { rescue } = (await again.json()) as { rescue: { id: string; receipts: string[] } };
  expect(rescue.id).toBe(id);
  expect(rescue.receipts).toHaveLength(2);
  expect(rescue.receipts.some((receipt) => first.includes(receipt))).toBe(false);

  await go(page, `/rescue/${id}`);
  // Still started, on the same day, with the same owners. The break that was mended has dropped off.
  await expect(page.getByText(started)).toBeVisible();
  await expect(page.getByLabel("Week 3 owner")).toHaveValue("Sam Ortiz");
  await expect(page.getByTestId("where-sources")).toHaveCount(0);
  await expect(page.getByTestId("brought-in-again")).toContainText(/Brought in again on \w{3} \d+, \d{4} by Dana Okafor\. The receipts rebuilt the first time are kept, under Rebuilt before\./);
  // They can be opened from the report, so "kept" has a place.
  await page.getByTestId("earlier-receipts").getByText(/^The first time: 5 receipts, replaced on/).click();
  await expect(page.getByTestId("earlier-receipts").getByRole("link", { name: "Prompt set for invoice coding" })).toHaveAttribute("href", `/receipts/${first[0]}`);
  // The receipts rebuilt the first time are still there, and say they were replaced. Nothing was deleted.
  await go(page, `/receipts/${first[0]}`);
  await expect(page.getByTestId("rescue-replaced")).toContainText("This receipt is from an earlier time the Invoice Coding Assistant pilot was brought in. Dana Okafor brought it in again on");
  await expect(page.getByRole("link", { name: "Back to the rescue report" })).toHaveAttribute("href", `/rescue/${id}`);
  expect(events("rescue_brought_in_again")).toEqual([{ actor: "Dana Okafor", detail: { rescue: id, name: "Invoice Coding Assistant", pieces: 2, files: 1, replaced: first.length } }]);
  // A rescue that was set aside, or has a signed decision, doesn't take a pilot in again.
  await post(`/api/desk/rescues/${id}/aside`, { reason: "Done with it", by: "Dana Okafor" });
  expect((await post("/api/desk/rescues", { ...pilotBody(), again: id })).status).toBe(409);
  await go(page, `/rescue/new?again=${id}`);
  await expect(page).toHaveURL(`${url}/rescue/${id}`);
  await expect(page.getByRole("link", { name: "Bring this pilot in again" })).toHaveCount(0);
});

test("setting one of two pilots aside says so on the screen that follows, which is the other pilot's report", async ({ page }) => {
  await setUpDesk();
  const first = await bringIn();
  await bringIn({ pilot: { name: "Contract Clause Finder", lead: "Dana Okafor" } });
  await go(page, `/rescue/${first.id}`);
  await page.getByRole("button", { name: "Set this rescue aside" }).click();
  await page.getByLabel("Why set it aside?").fill("Wrong folder");
  await page.getByRole("button", { name: "Set it aside" }).click();
  await expect(page).toHaveURL(`${url}/rescue?aside=${first.id}`);
  await expect(page.getByTestId("aside-done")).toHaveText("Invoice Coding Assistant was set aside. It's listed under Set aside, with your reason. The report below is for your other pilot, Contract Clause Finder, not the one you set aside. Go to Set aside");
  // The link goes down the page to the list.
  await expect(page.getByTestId("aside-done")).toBeInViewport();
  await page.getByTestId("aside-done").getByRole("link", { name: "Go to Set aside" }).click();
  await expect(page.getByTestId("set-aside")).toBeInViewport();
  await expect(page.locator(".rescue-verdict .question")).toHaveText("Can the Contract Clause Finder pilot be saved?");
  // It's said once. Opening Pilot rescue again doesn't repeat it.
  await go(page, "/rescue");
  await expect(page.getByTestId("aside-done")).toHaveCount(0);
});

test("a who box starts on the last person picked on this computer, and can still be changed", async ({ page }) => {
  await setUpDesk();
  const { id } = await bringIn();
  await go(page, `/rescue/${id}`);
  // Nobody picked yet: the usual default, the pilot's lead.
  await expect(page.getByLabel("Who is starting it?")).toHaveValue("Dana Okafor");
  await page.getByLabel("Who is starting it?").selectOption("Sam Ortiz");
  // The next who box, and the same one after a reload, start on Sam.
  await page.getByRole("button", { name: "Set this rescue aside" }).click();
  await expect(page.getByLabel("Who is setting it aside?")).toHaveValue("Sam Ortiz");
  await go(page, `/rescue/${id}`);
  await expect(page.getByLabel("Who is starting it?")).toHaveValue("Sam Ortiz");
  // It's only a starting point. Changing it back is what gets recorded.
  await page.getByLabel("Who is starting it?").selectOption("Dana Okafor");
  await page.getByRole("button", { name: "Start the rescue" }).click();
  await expect(page.getByText("Started by Dana Okafor on")).toBeVisible();
  // Someone who has left the desk isn't offered, remembered or not.
  await page.evaluate(() => window.localStorage.setItem("receipts-demo-v1", JSON.stringify({ who: "Someone Gone" })));
  await go(page, `/rescue/${id}`);
  await page.getByRole("button", { name: "Set this rescue aside" }).click();
  await expect(page.getByLabel("Who is setting it aside?")).toHaveValue("Dana Okafor");
});

test("on a short window, every button in the pinned panel can still be reached with a mouse", async ({ browser }) => {
  await setUpDesk();
  const { id } = await bringIn();
  await post(`/api/desk/rescues/${id}/start`, { by: "Dana Okafor" });
  const context = await browser.newContext({ viewport: { width: 1280, height: 620 } });
  const page = await context.newPage();
  await go(page, `/rescue/${id}`);
  // A click the way a hand makes one: at the place the button is drawn, which has to be inside the window.
  const press = async (name: string) => {
    const button = page.getByRole("button", { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    // Inside the window, to within a pixel: a button can sit on a fraction of one. The click lands on its middle.
    expect(box.y + box.height, `${name} is inside the window`).toBeLessThan(621);
    expect(box.y + box.height / 2, `the middle of ${name} is inside the window`).toBeLessThan(620);
    expect(box.y, `${name} is inside the window`).toBeGreaterThanOrEqual(0);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await press("Set this rescue aside");
  await expect(page.getByLabel("Why set it aside?")).toBeVisible();
  await press("Set it aside");
  await expect(page.getByText("Say why it's being set aside.")).toBeVisible();
  await page.getByLabel("Why set it aside?").fill("Testing a short window.");
  await press("Set it aside");
  await expect(page).toHaveURL(`${url}/rescue?aside=${id}`);
  await context.close();
});

test("two pilots get a list first, each with where it stands", async ({ page }) => {
  await setUpDesk();
  const first = await bringIn();
  await bringIn({ pilot: { name: "Contract Clause Finder", lead: "Sam Ortiz" }, answers: { date_order: "mdy" }, csvs: pilotBody().csvs.filter((csv) => csv.name.startsWith("spend")) });
  await post(`/api/desk/rescues/${first.id}/start`, { by: "Dana Okafor" });
  await go(page, "/rescue");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Two. One rescue has started.");
  const list = page.getByRole("region", { name: "Your pilots" }).or(page.locator("[aria-label='Your pilots']"));
  await expect(list).toContainText("Invoice Coding Assistant");
  await expect(list).toContainText("Dana Okafor leads. Broke in seven places.");
  await expect(list).toContainText("Contract Clause Finder");
  await expect(list).toContainText("Not started");
  await expect(list).toContainText("Sam Ortiz leads. Broke in three places.");
  // From a rebuilt receipt, the way back is to that pilot's own report, not to the list.
  await go(page, `/receipts/${first.receipts[0]}`);
  await page.getByRole("link", { name: "Back to the rescue report" }).click();
  await expect(page).toHaveURL(`${url}/rescue/${first.id}`);
  await go(page, "/rescue");
  await page.getByRole("link", { name: "Contract Clause Finder" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in three places.");
  await expect(page.getByText("No pilot log was brought in, so there are no pieces of work to rebuild.")).toBeVisible();
  // The fix that asks for a log hands over the template right there, and the weeks that wait on the log say so.
  await expect(page.getByTestId("where-no_record")).toContainText("Get the pilot log template on this page, under Where it broke.");
  await expect(page.getByRole("button", { name: "Get the pilot log template" })).toBeVisible();
  await expect(page.locator(".week-plan")).toContainText("This week waits on the pilot log.");
  await expect(page.locator(".week-plan")).not.toContainText("Nothing on record is missing here");
});

test("the report's download is the pilot log, byte for byte", async ({ request }) => {
  await setUpDesk();
  const { id } = await bringIn();
  const page = await request.get(`${url}/rescue/${id}`);
  const html = await page.text();
  const sha = /\/api\/desk\/files\/([0-9a-f]{64})/.exec(html)![1];
  const file = await request.get(`${url}/api/desk/files/${sha}`);
  expect(file.headers()["content-disposition"]).toContain("pilot-log.csv");
  expect(Buffer.from(await file.body()).toString("base64")).toBe(pilotBody().csvs.find((csv) => csv.name === "pilot-log.csv")!.base64);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the report and the list pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    await setUpDesk();
    const { id } = await bringIn();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    const check = async (what: string) => {
      await scan(page, `${what}, ${colorScheme}`);
      expect(await page.locator("body").innerText()).not.toContain("—");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${what} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    };
    await go(page, `/rescue/${id}`);
    await page.getByText("See every file").click();
    await check("report, draft");
    await page.getByRole("button", { name: "Start the rescue" }).click();
    await expect(page.locator(".patch")).toHaveCount(7);
    // At phone width each taped fix sits below its row's name and over the words it mends.
    const rows = page.locator(".row--hole");
    for (let i = 0; i < 7; i += 1) {
      const name = (await rows.nth(i).locator("dt").boundingBox())!;
      const tape = (await rows.nth(i).locator(".patch").boundingBox())!;
      const words = (await rows.nth(i).locator(".hole-label").boundingBox())!;
      expect(tape.y, `tape ${i} is below the row name`).toBeGreaterThanOrEqual(name.y + name.height - 1);
      expect(tape.y + tape.height, `tape ${i} covers the words under it`).toBeGreaterThanOrEqual(words.y + words.height - 2);
      // The tape is opaque, so the torn words under a fix can't show through it.
      const alpha = await rows.nth(i).locator(".patch").evaluate((el) => {
        const parts = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number);
        return parts.length > 3 ? parts[3] : 1;
      });
      expect(alpha, `tape ${i} is opaque`).toBe(1);
    }
    await page.getByRole("button", { name: "Set this rescue aside" }).click();
    await check("report, started");
    await bringIn({ pilot: { name: "Contract Clause Finder", lead: "Sam Ortiz" } });
    await go(page, "/rescue");
    await check("two pilots");
    await context.close();
  });
}
