import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, evidence, open, SCREENS } from "./helpers";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

test("no em dash in any file a reader's copy comes from", () => {
  const hits = [...walk("src"), ...walk("data")].filter((file) => readFileSync(file, "utf8").includes("—"));
  expect(hits).toEqual([]);
});

// The trust model is near the top of the README, where nobody can miss it, and the docs say plainly what isn't proved.
test("the README opens with the trust model, and the docs say where links open and whose word an agent's name is", () => {
  const readme = readFileSync("README.md", "utf8");
  const trust = readme.indexOf("## Trust model");
  expect(trust).toBeGreaterThan(0);
  expect(trust).toBeLessThan(readme.indexOf("## Start it"));
  const section = readme.slice(trust, readme.indexOf("## Start it"));
  for (const line of ["**Tamper-evident.**", "It can't show who sealed it", "**\"Signed\" means a named person approved it at the desk.**", "There are no logins", "**An AI agent's name is what the agent reports.**", "**What a link you were sent proves.**", "Nobody outside your office can open them yet."]) expect(section).toContain(line);
  expect(readme).toContain("Nobody outside your office can open them, even with sharing on. Verify links hosted on the web aren't built.");
  expect(readFileSync("docs/agents.md", "utf8")).toContain("An agent's name is what the agent reports about itself");
});

// "Signed" is a person approving at the desk. The record is tamper-evident. Nothing anywhere calls it a digital or
// cryptographic signature, or hints that one is coming.
test("no copy, doc or format file speaks of digital or cryptographic signatures", () => {
  const words = /digital(ly)?[ -]sign|cryptograph|signing key|public[ -]key|private key|e-?signature/i;
  const files = [...walk("src"), ...walk("data"), ...walk("docs"), ...walk("spec"), ...walk("scripts"), "README.md", "CLAUDE.md", "CONTRIBUTING.md"];
  const hits = files.filter((file) => words.test(readFileSync(file, "utf8")));
  expect(hits).toEqual([]);
});

for (const screen of SCREENS) {
  test(`${screen.name}: no em or en dash on screen`, async ({ page }) => {
    await open(page, screen.path);
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toMatch(/[—–]/);
    expect(await page.title()).not.toMatch(/[—–]/);
  });

  test(`${screen.name}: every tier and status has a word and a shape`, async ({ page }) => {
    await open(page, screen.path);
    const marks = page.locator(".mark");
    const count = await marks.count();
    for (let i = 0; i < count; i += 1) {
      await expect(marks.nth(i).locator("svg")).toHaveCount(1);
      expect((await marks.nth(i).innerText()).trim().length).toBeGreaterThan(2);
    }
  });
}

test("record the accessibility tree and announced text for each screen", async ({ page }) => {
  for (const screen of SCREENS) {
    await open(page, screen.path);
    evidence(`aria/${screen.name}.yml`, await page.locator("body").ariaSnapshot());
  }
  await open(page, "/receipts/r-1039");
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  evidence("aria/receipt-after-stamp.yml", await page.locator("body").ariaSnapshot());
  evidence("announced-on-stamp.txt", `${await page.getByTestId("announcer").innerText()}\n`);
});
