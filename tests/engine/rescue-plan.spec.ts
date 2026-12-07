import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { readReceipt } from "../../src/engine/desk";
import { getRescue, savePerson, setSetting } from "../../src/engine/records";
import { bringInPilot } from "../../src/engine/rescue";
import { presetById } from "../../src/lib/policies";
import { decisionTiming, rescueReport, todayIn, weekEnd } from "../../src/lib/rescue-plan";
import type { RescueRecord } from "../../src/lib/types";
import { csvBody, pilotBody } from "../support/pilot";

// The breaks and the four weeks, from the table in the plan, checked row by row against a real import.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `rescue-plan-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const NOW = "2026-11-11T15:00:00.000Z";

function bring(over: Parameters<typeof pilotBody>[0] = {}) {
  const db = deskDb();
  savePerson(db, { name: "Dana Okafor", role: "Controller", can_sign: true });
  savePerson(db, { name: "Sam Ortiz", role: "AP Lead", can_sign: false });
  setSetting(db, "clock", NOW);
  const record = bringInPilot(db, "desk", pilotBody(over) as never);
  const rescue = getRescue(db, record.id)!.doc;
  const receipts = rescue.receipts.map((id) => readReceipt(db, id)!);
  return { rescue, receipts };
}

const report = (rescue: RescueRecord, receipts: ReturnType<typeof bring>["receipts"], preset = "standard", now = NOW, zone = "America/Chicago") => rescueReport(rescue, receipts, presetById(preset), now, zone);

test("the sample pilot breaks in seven places, each in its week with its fix", () => {
  const { rescue, receipts } = bring();
  const result = report(rescue, receipts);
  expect(result.breaks.map((b) => [b.id, b.week])).toEqual([["owner", 1], ["sources", 2], ["tier", 2], ["checks", 3], ["budget", 3], ["cost", 4], ["outcome", 4]]);
  const by = Object.fromEntries(result.breaks.map((b) => [b.id, b]));
  expect(by.owner.what_happened).toBe("The last piece of work, on Oct 2, names nobody to own what happens next.");
  expect(by.owner.fix).toBe("Start the rescue. That makes Dana Okafor, who leads it, its owner.");
  expect(by.owner.fixed).toBeUndefined();
  expect(by.owner.receipt).toBe(receipts[4].id);
  expect(by.sources.what_happened).toBe("Two of five pieces have no sources on record.");
  expect(by.sources.fix).toBe("Find the sources for two pieces of work, or write them down again.");
  expect(by.sources.receipt).toBe(receipts[2].id);
  expect(by.tier.what_happened).toBe("The pilot ran without a policy, so nothing had a tier. Today your Standard policy makes one piece medium risk and four high. Four pieces count as high risk because nobody said what kind of work they are.");
  expect(by.tier.fix).toBe("Say what kind of work four pieces are, so your Standard policy sets their tier.");
  // Every fix says where it gets done.
  for (const item of result.breaks) expect(item.where.length, item.id).toBeGreaterThan(20);
  expect(by.owner.where).toBe("Here. Press Start the rescue, at the top of this page.");
  expect(by.sources.where).toBe("In your pilot log, in the Sources column. Then bring the pilot in again.");
  expect(by.tier.where).toBe("On the review step, when you bring the pilot in again. It asks what each of the log's words means.");
  expect(by.checks.fix).toBe("Agree on one check every new piece of work must pass, check its sources, and have a named approver sign each one.");
  expect(by.checks.where).toBe("On new receipts. Make a receipt for each new piece of work. Its sources are checked, its check is recorded and it is signed there. Rebuilt receipts can't be checked or signed.");
  expect(by.cost.where).toBe("In your pilot log, in the Cost column. Then bring the pilot in again. The spend that doesn't match is a question for whoever pays the bills, outside Inkfast.");
  expect(by.outcome.where).toBe("What each piece produced goes in your pilot log, in the Outcome column. The number that decides it goes in the reason you give on the go or no-go, in week 4.");
  expect(by.checks.what_happened).toBe("Nobody signed any of its five pieces of work. The pilot log describes a check on one piece, but nothing was checked on this desk.");
  expect(by.budget.gap).toBe("Over budget");
  expect(by.budget.what_happened).toBe("It spent $4,420 against a $3,000 budget, $1,420 over.");
  expect(by.budget.fix).toBe("Agree what the pilot may spend from here, now that its $3,000 budget is used up. Separately, your Standard policy flags any single new piece of work that costs over $200.");
  expect(by.budget.where).toBe("Between the people who pay for it. If they agree a new budget, bring this pilot in again and enter it on step 1. The limit for one piece is part of your policy, which you choose in Setup.");
  expect(by.cost.what_happened).toBe("One of five pieces has no cost on record, and $240 of spend isn't tied to any piece of work.");
  expect(by.cost.fix).toBe("Record what each piece cost, and find where $240 of spend went.");
  expect(by.cost.receipt).toBe(receipts[3].id);
  expect(by.outcome.what_happened).toBe("Four of five pieces have no outcome on record, so the spend has nothing to compare against.");
});

test("the facts are counted, dated and added up, and say where each came from", () => {
  const { rescue, receipts } = bring();
  const { facts, verdict, because } = report(rescue, receipts);
  expect(facts.started).toEqual({ date: "2026-08-01", how: "The first date in the spend sheet." });
  expect(facts.last).toEqual({ date: "2026-10-02", how: "The last date in the pilot log." });
  expect(facts.days_quiet).toBe(40);
  expect(facts.spent).toEqual({ cents: 442000, how: "From the spend sheet." });
  expect(facts.over_cents).toBe(142000);
  expect(facts.log_total).toEqual({ cents: 418000, from: 4, of: 5 });
  expect(facts.untied_cents).toBe(24000);
  expect(verdict).toBe("Not yet known. It broke in seven places.");
  expect(because).toBe("It went quiet 40 days ago, after spending $4,420 against a $3,000 budget. Nobody signed any of its five pieces of work.");
});

test("the four weeks: fixed goals, the fixes found, seven-day weeks from today, and the lead owns them all", () => {
  const { rescue, receipts } = bring();
  const { weeks, next, started } = report(rescue, receipts);
  expect(started).toBe(false);
  expect(weeks.map((w) => [w.from, w.to, w.owner])).toEqual([
    ["2026-11-11", "2026-11-17", "Dana Okafor"],
    ["2026-11-18", "2026-11-24", "Dana Okafor"],
    ["2026-11-25", "2026-12-01", "Dana Okafor"],
    ["2026-12-02", "2026-12-08", "Dana Okafor"],
  ]);
  expect(weeks.map((w) => w.goal)).toEqual(["Name an owner.", "Repair the sources and name the kinds of work.", "Run it live, with receipts and checks.", "Compare cost against outcome, and decide."]);
  expect(weeks[1].fixes.map((item) => item.fix)).toEqual(["Find the sources for two pieces of work, or write them down again.", "Say what kind of work four pieces are, so your Standard policy sets their tier."]);
  expect(weeks[1].fixes.every((item) => item.where.length > 20)).toBe(true);
  expect(weeks[3].done_when).toBe("A go or no-go is written on a signed receipt.");
  expect(next).toEqual({ action: "Start the rescue. That makes Dana Okafor, who leads it, its owner.", owner: "Dana Okafor", by: "2026-11-17" });
});

test("once started, the dates and owners stay put, whatever day it is", () => {
  const { rescue, receipts } = bring();
  const started: RescueRecord = { ...rescue, started: { by: "Dana Okafor", at: NOW, week1: "2026-11-16" }, owners: ["Dana Okafor", "Dana Okafor", "Sam Ortiz", "Dana Okafor"] };
  const later = report(started, receipts, "standard", "2026-12-01T15:00:00.000Z");
  expect(later.started).toBe(true);
  expect(later.weeks[0].from).toBe("2026-11-16");
  expect(later.weeks[2].owner).toBe("Sam Ortiz");
  // Starting is what mends the missing owner. The break stays on the report, marked fixed, and what happens
  // next moves on to the first break still open, with that week's owner and last day.
  const owner = later.breaks.find((b) => b.id === "owner")!;
  expect(owner.fixed).toBe("Fixed on Nov 11. Dana Okafor owns this rescue.");
  expect(owner.patch).toBe("Week 1: Dana Okafor owns this rescue.");
  expect(later.fixed).toBe(1);
  expect(later.verdict).toBe("Not yet known. It broke in seven places.");
  expect(later.next).toEqual({ action: "Find the sources for two pieces of work, or write them down again.", owner: "Dana Okafor", by: "2026-11-29" });
});

test("the plan follows the policy in force", () => {
  const { rescue, receipts } = bring();
  const strict = report(rescue, receipts, "strict");
  const budget = strict.breaks.find((b) => b.id === "budget")!;
  expect(budget.fix).toBe("Agree what the pilot may spend from here, now that its $3,000 budget is used up. Separately, your Strict policy flags any single new piece of work that costs over $50.");
  expect(strict.breaks.find((b) => b.id === "tier")!.what_happened).toContain("Today your Strict policy makes");
});

test("a kind someone matched lowers the count of pieces nobody said anything about", () => {
  const { rescue, receipts } = bring({ answers: { kinds: { "AP coding": "internal_analysis", forecast: "financial_forecast" } } });
  const tier = report(rescue, receipts).breaks.find((b) => b.id === "tier")!;
  expect(tier.what_happened).toBe("The pilot ran without a policy, so nothing had a tier. Today your Standard policy makes four pieces medium risk and one high.");
  expect(tier.fix).toBe("Check that each piece's kind is right, since your Standard policy set every tier after the fact.");
  // Every piece has a kind now, which the report can see for itself. So the break is marked fixed, and the count moves.
  expect(tier.fixed).toBe("Fixed. Every piece has a kind, so your Standard policy sets every tier.");
  expect(tier.patch).toBe("Week 2: Every piece has a kind, so Standard sets its tier.");
  expect(report(rescue, receipts).fixed).toBe(1);
  // With pieces nobody has named, it stays open.
  const open = bring();
  expect(report(open.rescue, open.receipts).breaks.find((b) => b.id === "tier")!.fixed).toBeUndefined();
  expect(report(open.rescue, open.receipts).fixed).toBe(0);
});

test("with no log, the breaks say there's no record, and nothing is invented per piece", () => {
  const spendOnly = pilotBody().csvs.filter((csv) => csv.name.startsWith("spend"));
  // 08/01 could be August 1 or January 8, so the person says which.
  const { rescue, receipts } = bring({ csvs: spendOnly, pilot: { name: "Clause Finder", lead: "Sam Ortiz" }, answers: { date_order: "mdy" } });
  const result = report(rescue, receipts);
  expect(receipts).toHaveLength(0);
  expect(result.breaks.map((b) => b.id)).toEqual(["owner", "no_record", "budget"]);
  expect(result.breaks[0].what_happened).toBe("No pilot log, so nobody is on record as owning what happens next.");
  expect(result.breaks[1].fix).toBe("Write down the work the pilot did, one row for each piece.");
  expect(result.breaks[1].where).toBe("In a spreadsheet. Get the pilot log template on this page, under Where it broke. Fill it in and save it as CSV. Then bring this pilot in again, with its log.");
  // Weeks that wait on the log say so. They don't say nothing is missing.
  expect(result.weeks[1].detail).toBe("This week waits on the pilot log. Once the log is brought in, the report says which sources and kinds of work need repair.");
  expect(result.weeks[3].detail).toBe("This week waits on the pilot log too. Once the log is brought in, compare what the pilot cost with what it produced.");
  expect(result.weeks.map((week) => week.detail).join(" ")).not.toContain("Nothing on record is missing");
  expect(result.breaks[2].fix).toBe("Agree a budget for the pilot. Until there is one, your Standard policy still flags any single new piece of work that costs over $200.");
  expect(result.breaks[2].gap).toBe("No budget");
  expect(result.verdict).toBe("Not yet known. It broke in three places.");
  expect(result.because).toBe("It went quiet 41 days ago, after spending $4,420. No pilot log was brought in, so its work isn't on record.");
  expect(result.next.owner).toBe("Sam Ortiz");
});

test("a missing cost is never counted as zero", () => {
  const { rescue, receipts } = bring({ files: [], csvs: [csvBody("log.csv", "Date,What was made,Cost\n2026-09-01,One,\n2026-09-02,Two,TBD\n")], pilot: { name: "P", lead: "Dana Okafor", budget: "100" } });
  const result = report(rescue, receipts);
  expect(result.facts.log_total).toEqual({ cents: 0, from: 0, of: 2 });
  expect(result.facts.spent).toBeNull();
  expect(result.facts.over_cents).toBeNull();
  expect(result.breaks.find((b) => b.id === "cost")!.what_happened).toBe("Two of two pieces have no cost on record.");
  expect(result.because).toBe("It went quiet 70 days ago. Nobody signed any of its two pieces of work.");
  // A total from only some of the pieces is a floor, and the headline says so.
  const some = bring({ files: [], csvs: [csvBody("log.csv", "Date,What was made,Cost\n2026-09-01,One,180\n2026-09-02,Two,\n")], pilot: { name: "Q", lead: "Dana Okafor" } });
  expect(report(some.rescue, some.receipts).because).toBe("It went quiet 70 days ago, after spending at least $180. Nobody signed any of its two pieces of work.");
});

test("a plan week is seven days from whatever day it starts, and today is read in the desk's time zone", () => {
  expect(weekEnd("2026-11-11")).toBe("2026-11-17");
  expect(weekEnd("2026-11-28")).toBe("2026-12-04");
  // Late Sunday in Chicago is already Monday in Tokyo.
  expect(todayIn("2026-11-16T03:00:00Z", "America/Chicago")).toBe("2026-11-15");
  expect(todayIn("2026-11-16T03:00:00Z", "Asia/Tokyo")).toBe("2026-11-16");
});

test("a decision says where in the plan it was written", () => {
  // Week 1 starts Monday Nov 16. The four weeks run seven days each, to Sunday Dec 13.
  const week1 = "2026-11-16";
  expect(decisionTiming(week1, "2026-11-12")).toEqual({ when: "before", week: null, words: "before week 1 of its four-week plan began" });
  expect(decisionTiming(week1, "2026-11-16").words).toBe("in week 1 of its four-week plan");
  expect(decisionTiming(week1, "2026-11-22").words).toBe("in week 1 of its four-week plan");
  expect(decisionTiming(week1, "2026-11-23").words).toBe("in week 2 of its four-week plan");
  expect(decisionTiming(week1, "2026-12-07")).toEqual({ when: "during", week: 4, words: "in week 4 of its four-week plan" });
  expect(decisionTiming(week1, "2026-12-13").words).toBe("in week 4 of its four-week plan");
  expect(decisionTiming(week1, "2026-12-14").words).toBe("after the four weeks of its plan");
});
