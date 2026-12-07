import { DatabaseSync } from "node:sqlite";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { alertLine, alertsFor, spendOf, stallOf } from "../src/lib/alerts";
import { costReport, dollars, type GroupBy } from "../src/lib/costs";
import { presetById } from "../src/lib/policies";
import type { Receipt } from "../src/lib/types";
import { expect, open, test } from "./helpers";

const standard = presetById("standard");
const strict = presetById("strict");
const light = presetById("light");
const NOW = "2026-11-06T15:42:00-05:00";

const live = (over: Partial<Receipt>): Receipt =>
  ({
    id: "r-1",
    spec_version: "0.1",
    created_at: "2026-11-01T09:00:00-05:00",
    provenance: "live",
    status: "waiting",
    work: { title: "A thing", kind: "internal_analysis", team: "Finance" },
    made_with: [],
    sources: [],
    risk_tier: { level: "medium", set_by: "policy", policy: "standard", rule: "" },
    checks: [],
    approved_by: null,
    cost: { total_usd: 10, private: false },
    outcome: null,
    next: null,
    stamp: null,
    ...over,
  }) as Receipt;

test.describe("alerts are worked out from the data and the policy", () => {
  test("a stall needs open work, idle for as long as the policy allows", () => {
    const quiet = live({});
    expect(stallOf(quiet, "2026-10-27T10:00:00-05:00", NOW, standard)).toMatchObject({ days: 10, note: "Stalled for 10 days. Standard flags after 7." });
    expect(stallOf(quiet, "2026-11-05T10:00:00-05:00", NOW, standard)).toBeNull();
    expect(stallOf(quiet, undefined, NOW, standard)).toBeNull();
    expect(stallOf(live({ status: "stamped" }), "2026-01-01T00:00:00Z", NOW, standard)).toBeNull();
    expect(stallOf(live({ status: "withdrawn" }), "2026-01-01T00:00:00Z", NOW, standard)).toBeNull();
    expect(stallOf(live({ provenance: "rebuilt" }), "2026-01-01T00:00:00Z", NOW, standard)).toBeNull();
    // Exactly on the line, and one hour short of it.
    expect(stallOf(quiet, "2026-10-30T15:42:00-05:00", NOW, standard)).not.toBeNull();
    expect(stallOf(quiet, "2026-10-30T16:42:00-05:00", NOW, standard)).toBeNull();
  });

  test("the same quiet receipt is judged differently under each policy", () => {
    const touched = "2026-10-27T10:00:00-05:00";
    const days = (preset: typeof standard) => stallOf(live({}), touched, NOW, preset);
    expect(days(light)).toBeNull();
    expect(days(standard)).not.toBeNull();
    expect(days(strict)).not.toBeNull();
  });

  test("spend compares in whole cents, and a missing cost or budget is no alert", () => {
    expect(spendOf(live({ cost: { total_usd: 238.4, budget_usd: 200, private: false } }))?.note).toBe("$38.40 over its $200 budget");
    expect(spendOf(live({ cost: { total_usd: 200, budget_usd: 200, private: false } }))).toBeNull();
    expect(spendOf(live({ cost: { total_usd: 0.1 + 0.2, budget_usd: 0.3, private: false } }))).toBeNull();
    expect(spendOf(live({ cost: { total_usd: 10, private: false } }))).toBeNull();
    expect(spendOf(live({ cost: { missing: true, reason: "x" } }))).toBeNull();
  });

  test("Home's line says it once, in words", () => {
    const stall = { kind: "stall", days: 9, note: "" } as const;
    const spend = { kind: "spend", over: 1, note: "" } as const;
    expect(alertLine({})).toBe("");
    expect(alertLine({ a: [stall] })).toBe("One has stalled.");
    expect(alertLine({ a: [stall], b: [stall] })).toBe("Two have stalled.");
    expect(alertLine({ a: [spend] })).toBe("One went over budget.");
    expect(alertLine({ a: [stall], b: [spend] })).toBe("One has stalled, and one went over budget.");
    expect(alertsFor([live({})], new Map(), NOW, standard)).toEqual({});
  });
});

test.describe("alerts on the desk", () => {
  test("Larkmoor shows its stall and its overspend, on the ticket and on Home", async ({ page }) => {
    await open(page, "/");
    await expect(page.getByTestId("alert-line")).toHaveText("One has stalled, and one went over budget.");
    await expect(page.locator('[data-ticket="r-1042"]')).toContainText("Stalled for 10 days. Standard flags after 7.");
    await expect(page.locator('[data-ticket="r-1037"]')).toContainText("$38.40 over its $200 budget");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. Nothing risky went out unsigned.");
  });

  test("the receipt itself says it has stalled", async ({ page }) => {
    await open(page, "/receipts/r-1042");
    await expect(page.locator("aside.rail")).toContainText("Stalled for 10 days. Standard flags after 7.");
  });

  test("changing the policy changes the alerts, and signed paper keeps its budget", async ({ page, request }) => {
    await request.post("/api/desk/policy", { data: { policy: "light" } });
    await open(page, "/");
    await expect(page.getByTestId("alert-line")).toHaveText("One went over budget.");
    await expect(page.locator('[data-ticket="r-1042"]')).not.toContainText("Stalled");
    await expect(page.locator('[data-ticket="r-1037"]')).toContainText("$38.40 over its $200 budget");
  });

  test("the list view says it too", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("switch", { name: /View as list/ }).check({ force: true });
    await expect(page.locator(".roll")).toContainText("Stalled for 10 days.");
  });

  test("work that keeps moving doesn't stall", async ({ page }) => {
    const db = new DatabaseSync("desk-data-test/demo.db");
    db.prepare("INSERT INTO events (receipt_id, at, actor, type) VALUES ('r-1042', '2026-11-05T09:00:00-05:00', 'Dele Adeyemi', 'edited')").run();
    db.close();
    await open(page, "/");
    await expect(page.getByTestId("alert-line")).toHaveText("One went over budget.");
  });

  test("alerts never reach a verify page", async ({ request }) => {
    for (const id of ["r-1042", "r-1037"]) {
      const html = await (await request.get(`/verify/${id}`)).text();
      expect(html, id).not.toContain("Stalled for");
      expect(html, id).not.toContain("over its");
      expect(html, id).not.toContain("Over budget");
    }
  });
});

const REPORT = (receipts: Receipt[], period: "week" | "days30" | "all" = "all", by: GroupBy = "outcome") =>
  costReport(receipts, { period, by, now: NOW, timeZone: "America/New_York", week: { start: "2026-11-02", end: "2026-11-08" }, kindLabels: { internal_analysis: "Internal analysis" } });

const signed = (over: Partial<Receipt>) => live({ status: "stamped", stamp: { mark: "x", algorithm: "sha-256", digest: "x", stamped_at: "2026-11-03T10:00:00-05:00" }, outcome: { type: "decision", summary: "Yes", private: false }, ...over });

test.describe("cost per outcome, the numbers", () => {
  test("by tool, a receipt made with two tools counts under each, and the page knows how many did", () => {
    const receipts: Receipt[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
    const report = REPORT(receipts, "week", "tool");
    expect(report.groups.map((g) => [g.label, g.items.length, dollars(g.cents), dollars(g.eachCents)])).toEqual([
      ["Claude", 6, "$257.40", "$42.90"],
      ["Microsoft Copilot in Excel", 2, "$17.40", "$8.70"],
      ["ChatGPT", 2, "$3.13", "$1.57"],
    ]);
    expect(report.overlap).toBe(2);
    // The total is still each receipt once.
    expect(dollars(report.cents)).toBe("$260.88");
    expect(report.count).toBe(8);
    // Only the tool grouping overlaps.
    expect(REPORT(receipts, "week", "outcome").overlap).toBe(0);
  });

  test("by AI agent, work a person filed sits in its own group, and each agent gets a tally", () => {
    const at = "2026-11-03T09:00:00-05:00";
    const filed = (agent: string) => ({ agent, via: "mcp" as const, at });
    const work = (id: string, agent: string | null, over: Partial<Receipt>) => {
      const base = over.status === "stamped" ? signed(over) : live(over);
      return { ...base, id, work: { ...base.work, ...(agent ? { filed_by: filed(agent) } : {}) } } as Receipt;
    };
    const receipts = [
      work("a1", "Ops Helper", { status: "stamped", cost: { total_usd: 2, private: false } }),
      work("a2", "Ops Helper", { status: "stamped", cost: { missing: true, reason: "Not said" } as never }),
      work("a3", "Ops Helper", { status: "waiting", cost: { total_usd: 1.5, private: false } }),
      work("a4", "Research Scout", { status: "withdrawn", withdrawn: { reason: "Wrong brief", by: "Sam Cole", at }, cost: { total_usd: 4, private: false } }),
      work("p1", null, { status: "stamped", cost: { total_usd: 10, private: false } }),
    ];
    const report = REPORT(receipts, "all", "agent");
    expect(report.groups.map((g) => [g.label, g.items.length, dollars(g.cents)])).toEqual([
      ["Filed by a person", 1, "$10"],
      ["Ops Helper", 1, "$2"],
    ]);
    expect(report.agents).toEqual([
      { agent: "Ops Helper", filed: 3, signed: 2, open: 1, withdrawn: 0, costKnown: 2, cents: 350 },
      { agent: "Research Scout", filed: 1, signed: 0, open: 0, withdrawn: 1, costKnown: 1, cents: 400 },
    ]);
  });

  test("Larkmoor's tape comes out exactly", () => {
    const receipts: Receipt[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
    const report = REPORT(receipts, "week");
    expect(report.count).toBe(8);
    expect(dollars(report.cents)).toBe("$260.88");
    expect(dollars(report.eachCents)).toBe("$32.61");
    expect(dollars(report.typicalCents)).toBe("$1.90");
    expect(report.biggest?.title).toBe("Competitor price research");
    expect(report.groups.map((g) => [g.label, g.items.length, dollars(g.cents), dollars(g.eachCents)])).toEqual([
      ["Numbers", 2, "$241.60", "$120.80"],
      ["Deliverables", 4, "$15.48", "$3.87"],
      ["Decisions", 2, "$3.80", "$1.90"],
    ]);
    expect(report.hours).toBe(20);
    expect(report.open.count).toBe(4);
    expect(dollars(report.open.cents)).toBe("$26.75");
    expect(report.noOutcome).toEqual([]);
    expect(report.unknownCost).toEqual([]);
    expect(REPORT(receipts, "week", "team").groups.map((g) => g.label)).toEqual(["Sales", "Operations", "Finance", "Marketing"]);
    expect(REPORT(receipts, "week", "team").groups.reduce((sum, g) => sum + g.cents, 0)).toBe(report.cents);
  });

  test("a missing cost is listed and never counted as $0", () => {
    const report = REPORT([signed({ id: "a", cost: { total_usd: 10, private: false } }), signed({ id: "b", cost: { missing: true, reason: "x" } })]);
    expect(report.count).toBe(1);
    expect(report.eachCents).toBe(1000);
    expect(report.unknownCost.map((r) => r.id)).toEqual(["b"]);
  });

  test("spend with no outcome stays visible, outside the answer", () => {
    const report = REPORT([signed({ id: "a", outcome: null, cost: { total_usd: 99, private: false } })]);
    expect(report.count).toBe(0);
    expect(report.noOutcome.map((r) => r.id)).toEqual(["a"]);
  });

  test("open work is apart, and recorded work counts", () => {
    const report = REPORT([live({ id: "o", cost: { total_usd: 7, private: false } }), live({ id: "n", cost: { missing: true, reason: "x" } }), live({ id: "r", status: "recorded", outcome: { type: "number", summary: "1", private: false } })]);
    expect(report.count).toBe(1);
    expect(report.open).toEqual({ cents: 700, count: 2, unknown: 1 });
  });

  test("an outcome or cost added after signing counts", () => {
    const report = REPORT([
      signed({
        id: "a",
        outcome: null,
        cost: { missing: true, reason: "x" },
        addenda: [
          { field: "outcome", value: { type: "number", summary: "1", private: true }, by: "x", at: NOW, hash: "1" },
          { field: "cost", value: { total_usd: 3.33, private: true }, by: "x", at: NOW, hash: "2" },
        ],
      }),
    ]);
    expect(report.count).toBe(1);
    expect(report.cents).toBe(333);
  });

  test("rebuilt and withdrawn work count for nothing, and periods keep to their dates", () => {
    expect(REPORT([signed({ provenance: "rebuilt" }), live({ status: "withdrawn" })]).count).toBe(0);
    const old = signed({ id: "old", stamp: { mark: "x", algorithm: "sha-256", digest: "x", stamped_at: "2026-01-03T10:00:00-05:00" } });
    const lastWeek = signed({ id: "last", stamp: { mark: "x", algorithm: "sha-256", digest: "x", stamped_at: "2026-10-25T10:00:00-05:00" } });
    const now = signed({ id: "now" });
    expect(REPORT([old, lastWeek, now], "week").count).toBe(1);
    expect(REPORT([old, lastWeek, now], "days30").count).toBe(2);
    expect(REPORT([old, lastWeek, now], "all").count).toBe(3);
  });

  test("cents never drift, however many small bills", () => {
    const many = Array.from({ length: 300 }, (_, i) => signed({ id: `r-${i}`, cost: { total_usd: 0.1, private: false } }));
    expect(REPORT(many).cents).toBe(3000);
    expect(dollars(REPORT(many).cents)).toBe("$30");
  });
});

test.describe("cost per outcome, on screen", () => {
  test("the answer first, then the tape, with each line opening to its receipts", async ({ page }) => {
    await open(page, "/costs");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("$32.61 for each thing it produced.");
    await expect(page.getByTestId("cost-detail")).toHaveText("$260.88 bought 8 signed outcomes. One receipt, Competitor price research, was $238.40 of that, and the typical outcome cost $1.90.");
    const numbers = page.locator('[data-group="Numbers"]');
    await expect(numbers.locator("td").nth(1)).toHaveText("$241.60");
    await numbers.locator("summary").focus();
    await page.keyboard.press("Enter");
    await numbers.getByRole("link", { name: "Competitor price research" }).click();
    await expect(page).toHaveURL(/\/receipts\/r-1037/);
  });

  test("group by team or kind, and the total never moves", async ({ page }) => {
    await open(page, "/costs");
    await page.getByRole("button", { name: "By team" }).click();
    await expect(page.getByRole("button", { name: "By team" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-group="Sales"] td').nth(1)).toHaveText("$252.88");
    await expect(page.locator("tfoot")).toContainText("$260.88");
    await page.getByRole("button", { name: "By kind of work" }).click();
    await expect(page.locator('[data-group="Market research"] td').nth(1)).toHaveText("$238.40");
    await expect(page.locator("tfoot")).toContainText("$260.88");
  });

  test("group by AI agent or by tool, with a plain line on what each grouping means", async ({ page }) => {
    await open(page, "/costs");
    await page.getByRole("button", { name: "By tool" }).click();
    await expect(page.getByRole("button", { name: "By tool" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-group="Claude"] td').nth(1)).toHaveText("$257.40");
    await expect(page.getByTestId("overlap-note")).toHaveText("2 receipts were made with more than one tool, so each counts once under each tool. The groups add up to more than the total.");
    await expect(page.locator("tfoot")).toContainText("$260.88");
    await page.getByRole("button", { name: "By AI agent" }).click();
    await expect(page.locator('[data-group="Filed by a person"] td').nth(1)).toHaveText("$260.88");
    await expect(page.getByTestId("agent-note")).toHaveText("An AI agent's name is what the agent reported about itself.");
    await expect(page.getByTestId("overlap-note")).toHaveCount(0);
    // Larkmoor's week has no work filed by an agent, and the note says where it would show.
    await expect(page.locator('[data-note="agents"]')).toContainText("No AI agent filed work this week. Work an agent files over MCP or the drop folder shows here.");
  });

  test("the notes under the tape say what isn't in it", async ({ page }) => {
    await open(page, "/costs");
    await expect(page.locator('[data-note="open"]')).toContainText("$26.75 across 4 receipts. It counts once someone signs it.");
    await expect(page.locator('[data-note="hours"]')).toContainText("20 hours on signed work. Shown on its own, and never turned into dollars.");
  });

  test("a stamp moves work into the count", async ({ page, request }) => {
    await request.post("/api/desk/receipts/r-1039/stamp", { data: { approver: "Priya Raman", next: { action: "Share it", owner: "Tomás Herrera", by: "2026-11-10" } } });
    await open(page, "/costs");
    await expect(page.getByTestId("cost-detail")).toContainText("$279.48 bought 9 signed outcomes.");
    await expect(page.locator('[data-note="open"]')).toContainText("$8.15 across 3 receipts.");
  });

  test("it's on the desk only: the numbers aren't on any verify page", async ({ request }) => {
    expect(await (await request.get("/verify/r-1038")).text()).not.toContain("$32.61");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(colorScheme, () => {
      test.use({ colorScheme });
      test("it passes axe, opened up, and fits a 320px screen", async ({ page }) => {
        await open(page, "/costs");
        await page.locator('[data-group="Numbers"] summary').click();
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(results.violations.map((v) => v.id)).toEqual([]);
        await page.setViewportSize({ width: 320, height: 700 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });
    });
  }
});
