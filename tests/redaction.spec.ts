import { readFileSync } from "node:fs";
import { expect, test, open } from "./helpers";

type AnyReceipt = {
  id: string;
  sources: { title: string; url?: string; private: boolean }[];
  cost: { private: boolean; total_usd: number };
  outcome: { private: boolean; summary: string } | null;
};

const receipts: AnyReceipt[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
const plain = JSON.parse(readFileSync("data/plain-language.json", "utf8")).receipts;

/** Every private string this receipt holds, including its plain-language version. */
function secretsOf(receipt: AnyReceipt) {
  const secrets = receipt.sources.filter((s) => s.private).flatMap((s) => [s.title, s.url ?? ""]);
  if (receipt.cost.private) secrets.push(`"total_usd":${receipt.cost.total_usd}`);
  if (receipt.outcome?.private) {
    secrets.push(receipt.outcome.summary);
    if (plain[receipt.id]?.outcome) secrets.push(plain[receipt.id].outcome);
  }
  return secrets.filter(Boolean);
}

/** Everything anyone's private data could hide in: every other receipt's secrets too. */
const everySecret = receipts.flatMap(secretsOf);

test("the sample really has private data to protect", () => {
  expect(secretsOf(receipts.find((r) => r.id === "r-1038")!).length).toBeGreaterThanOrEqual(6);
});

for (const receipt of receipts) {
  test(`verify/${receipt.id}: no private value reaches the browser in any response`, async ({ page }) => {
    const bodies: { url: string; body: string }[] = [];
    page.on("response", async (response) => {
      const type = response.headers()["content-type"] ?? "";
      if (/html|javascript|json|text|rsc/.test(type)) {
        try {
          bodies.push({ url: response.url(), body: await response.text() });
        } catch {
          // A navigation can drop a response body. The count check below still holds.
        }
      }
    });
    await open(page, `/verify/${receipt.id}`);
    await page.waitForTimeout(300);
    expect(bodies.length).toBeGreaterThan(3);

    const leaks: string[] = [];
    for (const { url, body } of bodies) {
      for (const secret of everySecret) {
        if (body.includes(secret) || body.includes(JSON.stringify(secret).slice(1, -1))) {
          leaks.push(`${secret} in ${url}`);
        }
      }
    }
    expect(leaks).toEqual([]);
  });
}

test("redaction is visible and says who chose it", async ({ page }) => {
  await open(page, "/verify/r-1038");
  const field = (name: string) => page.locator(`[data-field="${name}"]`);
  await expect(field("cost")).toHaveText(/Hidden by Larkmoor Provisions/);
  await expect(field("outcome")).toHaveText(/Hidden by Larkmoor Provisions/);
  await expect(field("sources")).toContainText("2 private sources hidden by Larkmoor Provisions. All were checked.");
  await expect(field("sources").getByRole("link")).toHaveCount(3);
});

test("what the brief says is always on a verify link is there", async ({ page }) => {
  await open(page, "/verify/r-1038");
  await expect(page.locator(".fields dt")).toHaveText(["Work", "Made with", "Sources", "Risk tier", "Checks", "Approved by", "Cost", "Outcome", "Next", "Stamp"]);
  await expect(page.locator('[data-field="approved_by"]')).toContainText("Grace Lindqvist");
  await expect(page.locator('[data-field="next"]')).toContainText("Ben Aldous owns this");
  await expect(page.getByTestId("seal")).toBeVisible();
});

test("the owner's view still shows the private values and says they are private", async ({ page }) => {
  await open(page, "/receipts/r-1038");
  await expect(page.locator('[data-field="cost"]')).toContainText("$14.20");
  await expect(page.locator('[data-field="cost"]')).toContainText("Private: hidden on verify links.");
});

test("an unsigned receipt never looks signed on its verify page", async ({ page }) => {
  await open(page, "/verify/r-1041");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet. Nobody has signed it.");
  await expect(page.getByTestId("seal")).toHaveCount(0);
  await expect(page.getByText("Checks: 1 pass, 1 fail.")).toBeVisible();
});

test("verify pages carry no desk navigation, say they are a sample, and ask not to be indexed", async ({ page }) => {
  await open(page, "/verify/r-1038");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByText("Sample data. Larkmoor Provisions is a made-up company.")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("rebuilt pilot receipts have no verify page", async ({ page }) => {
  await open(page, "/verify/rb-201");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("can't find");
});
