import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";
import { PILOT_FOLDER } from "./support/pilot";

// Bringing a real pilot in, in a browser, on a real empty desk with its own server and folder.
const PORT = 3122;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "rescue-import");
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

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const scan = async (page: Page, what: string) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${what}: ${v.id}`)).toEqual([]);
};

/** Step 1, filled in by keyboard alone. */
async function stepOne(page: Page) {
  await go(page, "/rescue/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Which pilot are you rescuing?");
  await page.getByLabel("What was it called?").focus();
  await page.keyboard.type("Invoice Coding Assistant");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Code supplier invoices to the right account.");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Finance");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Who is leading the rescue?")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.type("3000");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What did the pilot leave behind?");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
}

/** Step 2: the folder, chosen with the keyboard through the browser's own picker. */
async function chooseFolder(page: Page) {
  const picker = page.waitForEvent("filechooser");
  await page.getByTestId("pilot-folder").focus();
  await page.keyboard.press("Space");
  await (await picker).setFiles(PILOT_FOLDER);
  await expect(page.getByTestId("read-note")).toHaveText("Read 10 files on this computer. Nothing has been sent anywhere.");
}

test("the first run and Pilot rescue both open the second door", async ({ page }) => {
  await setUpDesk();
  await go(page, "/");
  await expect(page.getByRole("link", { name: "Rescue a stalled pilot" })).toHaveAttribute("href", "/rescue/new");
  await go(page, "/rescue");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("None brought in yet.");
  // What to have ready is a list to read. Nothing in it looks like a box to tick.
  await expect(page.locator(".ready-list li")).toHaveCount(3);
  await expect(page.locator(".ready-list rect, .ready-list input")).toHaveCount(0);
  await page.getByRole("link", { name: "Bring in a stalled pilot" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Which pilot are you rescuing?");
});

test("the whole import, by keyboard, from an empty desk to a rebuilt trail, with nothing sent anywhere", async ({ page }) => {
  await setUpDesk();
  await stepOne(page);
  await chooseFolder(page);
  await expect(page.getByLabel("Read as").first()).toBeVisible();
  const readAs = page.locator("select[id^='as-']");
  await expect(readAs).toHaveCount(2);
  await expect(page.getByText("8 other files.")).toBeVisible();
  await expect(page.getByText("Spreadsheet not a CSV yet? In Excel, choose File, Save As, then CSV UTF-8. In Google Sheets, choose File, Download, then Comma-separated values.")).toBeVisible();
  await page.getByRole("button", { name: "Next: check what was read" }).focus();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Is this what the pilot left behind?");
  await expect(page.getByTestId("review-answer")).toHaveText("5 pieces of work, at least $4,420 of spend, 10 files.");
  // The spend files Inkfast can't read are why it says "at least".
  await expect(page.getByRole("table", { name: "Your columns, and where they go" })).toContainText("A note. Not a signature.");
  await expect(page.getByText("Risk. Policy sets the tier, so Inkfast never reads one from an import.", { exact: false })).toBeVisible();
  await expect(page.getByText('Row 5: The cost says "TBD", which isn\'t a number, so the cost stays blank.')).toBeVisible();
  await expect(page.getByText("Row 6: It's blank, so it isn't one of the rows read.")).toBeVisible();
  await expect(page.getByText("invoice-september.pdf is counted as a spend file")).toBeVisible();
  // A file in the inputs folder that the log names as a source isn't called spend for having "invoice" in its name.
  await expect(page.getByText("July invoice batch.xlsx is counted as a spend file")).toHaveCount(0);

  // Kinds: matched by exact name only, and the rest are the person's to say.
  const kinds = page.getByRole("table", { name: "The log's words, and what they count as" });
  await expect(kinds.getByRole("columnheader")).toHaveText(["The log says", "Rows", "Counts as", "Risk tier"]);
  await expect(page.getByRole("heading", { name: "Cells Inkfast couldn't read, and rows it skipped" })).toBeVisible();
  await expect(page.locator("dl.totals")).toContainText("Pilot log1");
  await expect(kinds.getByRole("row", { name: /vendor review/ })).toContainText("Matched by name.");
  await expect(kinds.getByRole("row", { name: /vendor review/ })).toContainText("Medium");
  const ap = page.getByLabel("AP coding counts as");
  await expect(ap).toHaveValue("not_sure");
  await expect(kinds.getByRole("row", { name: /AP coding/ })).toContainText("High");
  await ap.focus();
  await ap.selectOption("internal_analysis");
  await expect(kinds.getByRole("row", { name: /AP coding/ })).toContainText("You picked Internal analysis.");
  await expect(kinds.getByRole("row", { name: /AP coding/ })).toContainText("Medium");

  await page.getByRole("button", { name: "Rebuild the trail" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/rescue\/p-[a-z2-7]{16}$/);
  await expect(page.getByRole("link", { name: "First 200 coded invoices", exact: true })).toBeVisible();
  expect(server.outsideCalls()).toBe("");
});

test("step 1 says what's missing, and focus goes to it", async ({ page }) => {
  await setUpDesk();
  await go(page, "/rescue/new");
  await page.getByRole("button", { name: "Next: what it left behind" }).click();
  await expect(page.locator("#p-name-error")).toHaveText("Say what the pilot was called.");
  await expect(page.getByTestId("form-error")).toContainText("One thing needs another look. Nothing was kept.");
  await expect(page.getByLabel("What was it called?")).toBeFocused();
  await expect(page.getByLabel("What was it called?")).toHaveAttribute("aria-invalid", "true");
  // Typing the fix takes the message away at once, and focus stays in the box being typed in.
  await page.keyboard.type("Invoice Coding Assistant");
  await expect(page.locator("#p-name-error")).toHaveCount(0);
  await expect(page.getByTestId("form-error")).toHaveCount(0);
  await expect(page.getByLabel("What was it called?")).toBeFocused();
  await expect(page.getByLabel("What was it called?")).not.toHaveAttribute("aria-invalid", "true");
});

test("step 2 asks for something before reading, and a date that could go either way is asked about once", async ({ page }) => {
  await setUpDesk();
  await stepOne(page);
  await page.getByRole("button", { name: "Next: check what was read" }).click();
  await expect(page.getByTestId("form-error")).toContainText("Choose what the pilot left behind first");
  const picker = page.waitForEvent("filechooser");
  await page.getByTestId("pilot-files").focus();
  await page.keyboard.press("Space");
  await (await picker).setFiles([{ name: "log.csv", mimeType: "text/csv", buffer: Buffer.from("Date,What was made,Cost\n03/04/2026,One,10\n") }]);
  await expect(page.getByTestId("read-note")).toHaveText("Read 1 file on this computer. Nothing has been sent anywhere.");
  await expect(page.getByTestId("not-found")).toContainText("No spend sheet among these files.");
  // Once something is chosen, the message asking for something is gone.
  await expect(page.getByTestId("form-error")).toHaveCount(0);
  await expect(page.locator("#p-files-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Next: check what was read" }).click();
  const rebuild = page.getByRole("button", { name: "Rebuild the trail" });
  // Switched off, it looks switched off, and the words beside it say why.
  if (await rebuild.isDisabled()) {
    expect(Number(await rebuild.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(0.6);
    expect(await rebuild.evaluate((el) => getComputedStyle(el).cursor)).toBe("not-allowed");
  }
  await expect(rebuild).toBeDisabled();
  await expect(page.getByRole("group", { name: /Is 03\/04\/2026 Mar 4 or Apr 3\?/ })).toBeVisible();
  // The question sits before the button it holds back, on every screen size.
  const questionTop = (await page.getByTestId("date-question").boundingBox())!.y;
  expect(questionTop).toBeLessThan((await rebuild.boundingBox())!.y);
  await expect(page.getByText("Answer this to rebuild the trail.")).toBeVisible();
  await page.getByRole("radio", { name: /Apr 3\./ }).check();
  await expect(page.getByTestId("date-effect")).toHaveText("Read that way, the pilot's dates run from Apr 3, 2026 to Apr 3, 2026.");
  await expect(rebuild).toBeEnabled();
  await rebuild.click();
  await expect(page).toHaveURL(/\/rescue\/p-/);
});

test("the template and the log from these files are written here, with nothing sent", async ({ page }) => {
  await setUpDesk();
  await stepOne(page);
  const template = page.waitForEvent("download");
  await page.getByRole("button", { name: "Get the pilot log template" }).click();
  const saved = await (await template).path();
  const text = readFileSync(saved!, "utf8");
  expect(text.split("\r\n")[0]).toBe("Date,What was made,Summary,Kind of work,Tool,Made by,Sources,Checks,Approved by,Cost,Hours,Outcome,Next step,Next owner,Files");
  await expect(page.getByRole("button", { name: "Start a log from these files" })).toBeDisabled();
  await chooseFolder(page);
  const fromFiles = page.waitForEvent("download");
  await page.getByRole("button", { name: "Start a log from these files" }).click();
  const rows = readFileSync((await (await fromFiles).path())!, "utf8").trim().split("\r\n");
  expect(rows.slice(1).map((row) => row.split(",").at(-1)).sort()).toEqual(["August coded.xlsx", "July coded.xlsx"]);
  expect(server.outsideCalls()).toBe("");
});

test("Larkmoor and a desk with no people say why, instead of starting", async ({ page }) => {
  await go(page, "/rescue/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add your people first.");
  await setUpDesk();
  await post("/api/desk/viewing", { viewing: "demo" });
  await go(page, "/rescue/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Larkmoor is a sample.");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every import screen passes axe and fits a 320px screen, ${colorScheme}`, async ({ browser }) => {
    await setUpDesk();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    const check = async (what: string) => {
      await scan(page, `${what}, ${colorScheme}`);
      expect(await page.locator("body").innerText()).not.toContain("—");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${what} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    };
    await go(page, "/rescue");
    await check("the door");
    await go(page, "/rescue/new");
    await check("step 1");
    await page.getByLabel("What was it called?").fill("Invoice Coding Assistant");
    await page.getByRole("button", { name: "Next: what it left behind" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What did the pilot leave behind?");
    await page.getByTestId("pilot-folder").setInputFiles(PILOT_FOLDER);
    await expect(page.getByTestId("read-note")).toContainText("Read 10 files");
    await check("step 2");
    await page.getByRole("button", { name: "Next: check what was read" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Is this what the pilot left behind?");
    await page.getByText("Change where a file belongs").click();
    await check("step 3");
    await page.getByRole("button", { name: "Rebuild the trail" }).click();
    await expect(page).toHaveURL(/\/rescue\/p-/);
    await go(page, "/rescue");
    await check("the list");
    await context.close();
  });
}

