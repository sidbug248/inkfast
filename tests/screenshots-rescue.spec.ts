import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";
import { PILOT_FOLDER } from "./support/pilot";

// The real import and its report, on a desk of their own. These rewrite tracked images, so they only run
// when asked: npm run screenshots
test.skip(!process.env.INKFAST_SCREENSHOTS, "Run npm run screenshots to refresh the images.");
// The pictures show what someone new sees: a browser that hasn't chosen anything yet.
test.use({ storageState: { cookies: [], origins: [] } });

const PORT = 3125;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "screenshots-rescue");
  url = server.url;
  const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } });
});
test.afterEach(async () => {
  await server.stop();
});

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

for (const colorScheme of ["light", "dark"] as const) {
  test(`screenshot the real import and its report, ${colorScheme}`, async ({ browser }) => {
    const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const shot = (name: string) => page.screenshot({ path: `screenshots/${name}-${colorScheme}.png`, fullPage: true });
    await go(page, "/rescue");
    await shot("rescue-door");
    await page.getByRole("link", { name: "Bring in a stalled pilot" }).click();
    await page.getByLabel("What was it called?").fill("Invoice Coding Assistant");
    await page.getByLabel("What was it for? One line.").fill("Code supplier invoices to the right account, so accounts payable can close the month faster.");
    await page.getByLabel(/Which team ran it/).fill("Finance");
    await page.getByLabel(/What was its budget/).fill("3000");
    await shot("rescue-step-1");
    await page.getByRole("button", { name: "Next: what it left behind" }).click();
    await page.getByTestId("pilot-folder").setInputFiles(PILOT_FOLDER);
    await expect(page.getByTestId("read-note")).toContainText("Read 10 files");
    await shot("rescue-step-2");
    await page.getByRole("button", { name: "Next: check what was read" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Is this what the pilot left behind?");
    await shot("rescue-step-3");
    await page.getByRole("button", { name: "Rebuild the trail" }).click();
    await expect(page).toHaveURL(/\/rescue\/p-/);
    await page.waitForTimeout(400);
    await shot("rescue-report");
    await page.getByRole("button", { name: "Start the rescue" }).click();
    await expect(page.getByTestId("pilot")).toHaveClass(/paper--rescued/, { timeout: 3000 });
    await page.waitForTimeout(1600);
    await shot("rescue-report-started");
    await page.getByRole("link", { name: "First 200 coded invoices", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("First 200 coded invoices");
    await page.waitForTimeout(1500);
    await shot("receipt-rebuilt-import");
    await context.close();
  });
}
