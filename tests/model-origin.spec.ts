import AxeBuilder from "@axe-core/playwright";
import { checkProof } from "../scripts/proof-checker.mjs";
import { originShort, originWords } from "../src/lib/model-origin";
import { expect, test, open } from "./helpers";

// Model origin: each tool can say who provides its model and where it ran. Optional, for people and for agents.
// It's sealed into new receipts only. A receipt without it is written, sealed and checked exactly as before.

test("the sample forecast says where each model came from, on the receipt and on its verify page once signed", async ({ page, request }) => {
  await open(page, "/receipts/r-1039");
  await expect(page.getByTestId("model-origin")).toHaveText(["From Microsoft. Ran in Microsoft's cloud.", "From Anthropic. Ran in Anthropic's cloud."]);
  await page.getByRole("button", { name: "Approve and stamp" }).click();
  await expect(page.getByTestId("seal")).toBeVisible();
  const href = (await page.getByRole("link", { name: "Open the verify page" }).getAttribute("href"))!;
  await open(page, href);
  await expect(page.getByTestId("model-origin")).toHaveText(["From Microsoft. Ran in Microsoft's cloud.", "From Anthropic. Ran in Anthropic's cloud."]);
  // The origin is in what was sealed, and the outside checker agrees with the seal.
  const proof = await (await request.get("/verify/r-1039/proof.json")).json();
  expect(checkProof(proof)).toEqual([]);
  expect(JSON.stringify(proof)).toContain('"ran_in":"provider_cloud"');
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

test("a receipt with an origin is written as v0.5, one without is written as before, and a made-up place is refused", async ({ request }) => {
  const base = { kind: "internal_briefing", made_by: { name: "Tomás Herrera" }, sources: [], checks: [], cost: { total_usd: 2 } };
  const withOrigin = await request.post("/api/desk/receipts", { data: { ...base, title: "Local summary", made_with: [{ tool: "qwen3:8b", provider: "Ollama", ran_in: "this_computer" }] } });
  expect(withOrigin.status()).toBe(200);
  const made = (await withOrigin.json()).receipt;
  expect(made.spec_version).toBe("0.5");
  expect(made.made_with).toEqual([{ tool: "qwen3:8b", provider: "Ollama", ran_in: "this_computer" }]);
  const without = (await (await request.post("/api/desk/receipts", { data: { ...base, title: "Plain summary", made_with: [{ tool: "Claude", provider: "  ", ran_in: "" }] } })).json()).receipt;
  expect(without.spec_version).toBe("0.3");
  expect(without.made_with).toEqual([{ tool: "Claude" }]);
  const wrong = await request.post("/api/desk/receipts", { data: { ...base, title: "Odd", made_with: [{ tool: "Claude", ran_in: "the moon" }] } });
  expect(wrong.status()).toBe(422);
  expect(JSON.stringify(await wrong.json())).toContain("Say where the model ran: the provider's cloud, this computer, or not known.");
});

test("the new-receipt form asks for the provider and where it ran, both optional", async ({ page }) => {
  await open(page, "/receipts/new");
  await expect(page.getByLabel("Model provider (optional)")).toHaveCount(1);
  const where = page.getByLabel("Where it ran (optional)");
  await expect(where.locator("option")).toHaveText(["Not said", "The provider's cloud", "This computer", "Not known"]);
});

test("the words for each place, and the PDF stamp's short line", () => {
  expect(originWords({ tool: "qwen3:8b", provider: "Ollama", ran_in: "this_computer" }, "Larkmoor Provisions")).toBe("From Ollama. Ran on a computer at Larkmoor Provisions, not in a provider's cloud.");
  expect(originWords({ tool: "Claude", ran_in: "unknown" }, "Larkmoor Provisions")).toBe("Where it ran isn't known.");
  expect(originWords({ tool: "Claude", ran_in: "provider_cloud" }, "Larkmoor Provisions")).toBe("Ran in the provider's cloud.");
  expect(originShort({ tool: "Claude", model: "Claude Sonnet 5.5", provider: "Anthropic", ran_in: "provider_cloud" })).toBe("Claude Sonnet 5.5, Anthropic, provider's cloud");
});
