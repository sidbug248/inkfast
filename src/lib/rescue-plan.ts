// Where a stalled pilot broke, and the four weeks that get it to a go or no-go. Pure rules from a fixed table:
// each kind of break has one week and one fix, written from a fixed sentence and the counts found. No sentence
// here is written by a model, and the headline never says the pilot works.
import { moneyFromCents, plural } from "./format";
import { NOT_SURE, tierFor } from "./policy";
import { isGap, isStep, type Preset, type Receipt, type RescueRecord, type TierLevel } from "./types";

export type BreakId = "owner" | "no_record" | "sources" | "tier" | "checks" | "budget" | "cost" | "outcome";

export type Break = {
  id: BreakId;
  week: 1 | 2 | 3 | 4;
  /** The row on the crumpled paper. */
  field: string;
  /** What's missing, as a title. */
  gap: string;
  what_happened: string;
  fix: string;
  /** Where the fix gets done, in plain words. A fix nobody can find a place for isn't a plan. */
  where: string;
  /** The short line taped over the hole. */
  patch: string;
  /** The rebuilt receipt that shows this break, if one does. */
  receipt?: string;
  /** Set once the break is mended, as a sentence saying when and how. The break stays on the report. */
  fixed?: string;
};

export type PlanWeek = {
  week: 1 | 2 | 3 | 4;
  goal: string;
  /** What the week is for when it has no breaks of its own. */
  detail: string;
  /** This week's fixes, each with where it gets done, and whether it's already mended. */
  fixes: { id: BreakId; fix: string; where: string; fixed?: string }[];
  done_when: string;
  from: string;
  to: string;
  owner: string;
};

export type PilotFacts = {
  started: { date: string; how: string } | null;
  last: { date: string; how: string } | null;
  days_quiet: number | null;
  spent: { cents: number; how: string } | null;
  budget_cents: number | null;
  over_cents: number | null;
  log_total: { cents: number; from: number; of: number };
  untied_cents: number;
  log_over_cents: number;
  pieces: number;
};

export type Report = {
  facts: PilotFacts;
  breaks: Break[];
  weeks: PlanWeek[];
  verdict: string;
  because: string;
  next: { action: string; owner: string; by: string };
  started: boolean;
  /** How many of the breaks are mended so far. */
  fixed: number;
  /** The signed go or no-go, once there is one. It closes the rescue. */
  decision?: NonNullable<Decided["signed"]>;
  /** A go or no-go that's written and still waiting for a named approver's stamp. */
  pending?: NonNullable<Decided["open"]>;
  /** A decision that was signed and then withdrawn, while no signed decision stands. The rescue is open again. */
  lapsed?: NonNullable<Decided["withdrawn"]>;
};

/** The go or no-go receipts for a rescue, as the report needs them. Worked out from the receipts on every read, so withdrawing a decision reopens its rescue. */
export type Decided = {
  signed?: { id: string; choice: "go" | "no_go" | null; why: string; by: string; at: string; next: { action: string; owner: string; by?: string } | null };
  open?: { id: string; by: string };
  /** The last decision that was signed and then withdrawn. */
  withdrawn?: { id: string; choice: "go" | "no_go" | null; signed_at: string; by: string; at: string; reason: string };
};

const WEEKS: { goal: string; detail: string; done_when: string }[] = [
  { goal: "Name an owner.", detail: "Start the rescue, so one person owns it.", done_when: "The rescue has started, and one person owns it." },
  { goal: "Repair the sources and name the kinds of work.", detail: "Nothing on record is missing here. Check that the sources and kinds still look right.", done_when: "The pilot log names its sources, and every piece of work has a kind." },
  { goal: "Run it live, with receipts and checks.", detail: "Give each new piece of work a receipt and a named approver.", done_when: "Every new piece of work this week has a stamped receipt." },
  { goal: "Compare cost against outcome, and decide.", detail: "Compare what the pilot cost with what it produced.", done_when: "A go or no-go is written on a signed receipt." },
];

const NO_LOG_DETAIL: Partial<Record<number, string>> = {
  2: "This week waits on the pilot log. Once the log is brought in, the report says which sources and kinds of work need repair.",
  4: "This week waits on the pilot log too. Once the log is brought in, compare what the pilot cost with what it produced.",
};

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const countWord = (n: number) => NUMBER_WORDS[n] ?? n.toLocaleString("en-US");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Oct 2", from a calendar date. */
export const shortDate = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;

/** One rule for money everywhere: whole dollars show no cents, anything else shows two. */
export const dollars = moneyFromCents;

/** Today's calendar date in the desk's time zone. */
export function todayIn(now: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(new Date(now));
}

const addDays = (date: string, days: number) => {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

/** Whole days from one calendar date to another. */
export const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);

/** The last day of a plan week that starts on this day. A week is seven days, starting on whatever day the rescue started. */
export const weekEnd = (from: string) => addDays(from, 6);

const pieces = (n: number) => `${countWord(n)} ${plural(n, "piece", "pieces")}`;
const Cap = (text: string) => text.replace(/^./, (c) => c.toUpperCase());
const Pieces = (n: number) => Cap(pieces(n));

/** What the pilot's own record says, worked out from the log and the spend sheet. */
export function pilotFacts(rescue: RescueRecord, receipts: Receipt[], today: string): PilotFacts {
  const logDates = receipts.map((r) => r.rebuilt?.dated).filter((d): d is string => !!d).sort();
  const candidates: { date: string; how: string }[] = [];
  if (logDates.length) candidates.push({ date: logDates[0], how: "The first date in the pilot log." });
  if (rescue.spend?.first) candidates.push({ date: rescue.spend.first, how: "The first date in the spend sheet." });
  const started = candidates.sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
  const ends: { date: string; how: string }[] = [];
  if (logDates.length) ends.push({ date: logDates[logDates.length - 1], how: "The last date in the pilot log." });
  if (rescue.spend?.last) ends.push({ date: rescue.spend.last, how: "The last date in the spend sheet." });
  const last = ends.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;

  const costed = receipts.filter((r) => !isGap(r.cost) && r.cost.total_usd !== undefined);
  const logCents = costed.reduce((sum, r) => sum + Math.round((r.cost as { total_usd: number }).total_usd * 100), 0);
  const log_total = { cents: logCents, from: costed.length, of: receipts.length };
  let spent: PilotFacts["spent"] = null;
  if (rescue.spend) spent = { cents: rescue.spend.cents, how: "From the spend sheet." };
  else if (costed.length) spent = { cents: logCents, how: `From the pilot log, from ${countWord(costed.length)} of ${pieces(receipts.length)}. Nobody brought in a spend sheet.` };
  const budget_cents = rescue.pilot.budget_usd === undefined ? null : Math.round(rescue.pilot.budget_usd * 100);
  const over_cents = spent && budget_cents !== null && spent.cents > budget_cents ? spent.cents - budget_cents : null;
  const untied_cents = rescue.spend && rescue.log ? Math.max(0, rescue.spend.cents - logCents) : 0;
  const log_over_cents = rescue.spend && rescue.log ? Math.max(0, logCents - rescue.spend.cents) : 0;
  return { started, last, days_quiet: last ? daysFrom(last.date, today) : null, spent, budget_cents, over_cents, log_total, untied_cents, log_over_cents, pieces: receipts.length };
}

/** Every break, in the table's order. */
export function breaksOf(rescue: RescueRecord, receipts: Receipt[], preset: Preset, facts: PilotFacts, startedOn?: string): Break[] {
  const out: Break[] = [];
  const n = receipts.length;
  const hasLog = !!rescue.log;
  const perPiece = (budget: number) => dollars(Math.round(budget * 100));

  // Week 1
  const latest = [...receipts].sort((a, b) => (a.rebuilt?.dated ?? "").localeCompare(b.rebuilt?.dated ?? "") || (a.rebuilt?.row ?? 0) - (b.rebuilt?.row ?? 0)).at(-1);
  const owned = latest && isStep(latest.next) && latest.next.owner;
  if (!hasLog || !owned) {
    out.push({
      id: "owner",
      week: 1,
      field: "Owner",
      gap: "Missing owner",
      what_happened: !hasLog
        ? "No pilot log, so nobody is on record as owning what happens next."
        : latest!.rebuilt?.dated
          ? `The last piece of work, on ${shortDate(latest!.rebuilt.dated)}, names nobody to own what happens next.`
          : "The last piece of work in the log names nobody to own what happens next.",
      // Starting the rescue is what names the owner: its lead. Until then the break is open, and after that it says so.
      fix: `Start the rescue. That makes ${rescue.pilot.lead}, who leads it, its owner.`,
      where: "Here. Press Start the rescue, at the top of this page.",
      patch: startedOn ? `Week 1: ${rescue.pilot.lead} owns this rescue.` : `Week 1: Start the rescue, so ${rescue.pilot.lead} owns it.`,
      ...(startedOn ? { fixed: `Fixed on ${shortDate(startedOn)}. ${rescue.pilot.lead} owns this rescue.` } : {}),
      ...(latest ? { receipt: latest.id } : {}),
    });
  }
  if (!hasLog) {
    out.push({
      id: "no_record",
      week: 1,
      field: "Record",
      gap: "No record",
      what_happened: "No pilot log was brought in, so there's no record of what the pilot made.",
      fix: "Write down the work the pilot did, one row for each piece.",
      where: "In a spreadsheet. Get the pilot log template on this page, under Where it broke. Fill it in and save it as CSV. Then bring this pilot in again, with its log.",
      patch: "Week 1: Write down what the pilot made.",
    });
  }

  // Week 2
  const noSources = receipts.filter((r) => isGap(r.sources));
  if (noSources.length) {
    out.push({
      id: "sources",
      week: 2,
      field: "Sources",
      gap: "Missing sources",
      what_happened: `${Cap(countWord(noSources.length))} of ${pieces(n)} ${noSources.length === 1 ? "has" : "have"} no sources on record.`,
      fix: `Find the sources for ${pieces(noSources.length)} of work, or write them down again.`,
      where: "In your pilot log, in the Sources column. Then bring the pilot in again.",
      patch: `Week 2: Find the sources for ${pieces(noSources.length)} of work.`,
      receipt: noSources[0].id,
    });
  }
  if (hasLog && n) {
    const levels = receipts.map((r) => tierFor(r.work.kind, preset).level);
    const count = (level: TierLevel) => levels.filter((l) => l === level).length;
    const parts = (["low", "medium", "high"] as TierLevel[]).filter((level) => count(level)).map((level, index) => (index === 0 ? `${pieces(count(level))} ${level} risk` : `${countWord(count(level))} ${level}`));
    const unsure = receipts.filter((r) => r.work.kind === NOT_SURE);
    // A piece the log gives no kind for can only be mended in the log. A word nobody matched is mended on the review.
    const unnamed = unsure.filter((r) => !r.rebuilt || r.rebuilt.kind.how === "not_said");
    const listed = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
    out.push({
      id: "tier",
      week: 2,
      field: "Risk tier",
      gap: "Missing risk tier",
      what_happened:
        `The pilot ran without a policy, so nothing had a tier. Today your ${preset.name} policy makes ${listed}.` +
        (unsure.length ? ` ${Pieces(unsure.length)} ${unsure.length === 1 ? "counts" : "count"} as high risk because nobody said what kind of work ${unsure.length === 1 ? "it is" : "they are"}.` : ""),
      fix: unsure.length
        ? `Say what kind of work ${pieces(unsure.length)} ${unsure.length === 1 ? "is" : "are"}, so your ${preset.name} policy sets ${unsure.length === 1 ? "its" : "their"} tier.`
        : `Check that each piece's kind is right, since your ${preset.name} policy set every tier after the fact.`,
      where: !unsure.length
        ? "On each rebuilt receipt, under Risk tier. To change a kind, bring the pilot in again and pick it on the review step."
        : unnamed.length === unsure.length
          ? "In your pilot log, in the Kind of work column. Then bring the pilot in again."
          : unnamed.length
            ? "On the review step, when you bring the pilot in again. For a piece the log gives no kind for, fill in its Kind of work column first."
            : "On the review step, when you bring the pilot in again. It asks what each of the log's words means.",
      patch: unsure.length ? `Week 2: Say what kind of work ${pieces(unsure.length)} ${unsure.length === 1 ? "is" : "are"}.` : `Week 2: Every piece has a kind, so ${preset.name} sets its tier.`,
      // The report can see this one for itself: once every piece has a kind, policy has set every tier.
      ...(unsure.length ? {} : { fixed: `Fixed. Every piece has a kind, so your ${preset.name} policy sets every tier.` }),
      receipt: (unsure[0] ?? receipts[0]).id,
    });
  }

  // Week 3
  if (hasLog && n) {
    const described = receipts.filter((r) => r.rebuilt?.claims.checks).length;
    out.push({
      id: "checks",
      week: 3,
      field: "Checks",
      gap: "No checks or sign-off",
      what_happened:
        `Nobody signed any of its ${pieces(n)} of work.` +
        (described ? ` The pilot log describes a check on ${pieces(described)}, but nothing was checked on this desk.` : " Nothing was checked on this desk."),
      fix: "Agree on one check every new piece of work must pass, check its sources, and have a named approver sign each one.",
      where: "On new receipts. Make a receipt for each new piece of work. Its sources are checked, its check is recorded and it is signed there. Rebuilt receipts can't be checked or signed.",
      patch: "Week 3: One check for every piece, and a named approver.",
      receipt: receipts[0].id,
    });
  }
  if (facts.budget_cents === null) {
    out.push({
      id: "budget",
      week: 3,
      field: "Spend",
      gap: "No budget",
      what_happened: "Nobody set a budget, so there was nothing to hold the spend to.",
      fix: `Agree a budget for the pilot. Until there is one, your ${preset.name} policy still flags any single new piece of work that costs over ${perPiece(preset.spend_budget_usd)}.`,
      where: "Between the people who pay for it. Inkfast asks for the pilot's budget on step 1, so it goes in when you bring the pilot in again.",
      patch: "Week 3: Agree a budget for the pilot.",
    });
  } else if (facts.over_cents !== null) {
    out.push({
      id: "budget",
      week: 3,
      field: "Spend",
      gap: "Over budget",
      what_happened: `It spent ${dollars(facts.spent!.cents)} against a ${dollars(facts.budget_cents)} budget, ${dollars(facts.over_cents)} over.`,
      // Two different limits: the pilot's own budget, typed in on step 1, and the policy's limit for one piece of work.
      fix: `Agree what the pilot may spend from here, now that its ${dollars(facts.budget_cents)} budget is used up. Separately, your ${preset.name} policy flags any single new piece of work that costs over ${perPiece(preset.spend_budget_usd)}.`,
      where: "Between the people who pay for it. If they agree a new budget, bring this pilot in again and enter it on step 1. The limit for one piece is part of your policy, which you choose in Setup.",
      patch: "Week 3: Agree what the pilot may spend from here.",
    });
  }

  // Week 4
  if (hasLog && n) {
    const noCost = receipts.filter((r) => isGap(r.cost) || r.cost.total_usd === undefined);
    if (noCost.length || facts.untied_cents > 0 || facts.log_over_cents > 0) {
      const said: string[] = [];
      if (noCost.length) said.push(`${Cap(countWord(noCost.length))} of ${pieces(n)} ${noCost.length === 1 ? "has" : "have"} no cost on record`);
      if (facts.untied_cents > 0) said.push(`${said.length ? "and " : ""}${dollars(facts.untied_cents)} of spend isn't tied to any piece of work`);
      let what = said.length ? `${said.join(", ")}.` : "";
      if (facts.log_over_cents > 0) what += `${what ? " " : ""}The pilot log adds up to ${dollars(facts.log_over_cents)} more than the spend sheet shows.`;
      const fixes: string[] = [];
      if (noCost.length) fixes.push("Record what each piece cost");
      if (facts.untied_cents > 0) fixes.push(`${fixes.length ? "and find" : "Find"} where ${dollars(facts.untied_cents)} of spend went`);
      if (facts.log_over_cents > 0) fixes.push(`${fixes.length ? "and check" : "Check"} the log's costs against the spend sheet`);
      out.push({
        id: "cost",
        week: 4,
        field: "Cost",
        gap: "Missing cost",
        what_happened: Cap(what),
        fix: `${fixes.join(", ")}.`,
        where:
          (noCost.length ? "In your pilot log, in the Cost column. Then bring the pilot in again." : "") +
          (facts.untied_cents > 0 || facts.log_over_cents > 0 ? `${noCost.length ? " " : ""}The spend that doesn't match is a question for whoever pays the bills, outside Inkfast.` : ""),
        patch: facts.untied_cents > 0 && noCost.length ? `Week 4: Record each cost, and find where ${dollars(facts.untied_cents)} went.` : noCost.length ? "Week 4: Record what each piece cost." : `Week 4: Find where ${dollars(facts.untied_cents)} went.`,
        ...(noCost[0] ? { receipt: noCost[0].id } : {}),
      });
    }
    const noOutcome = receipts.filter((r) => r.outcome === null || isGap(r.outcome));
    if (noOutcome.length) {
      out.push({
        id: "outcome",
        week: 4,
        field: "Outcome",
        gap: "Missing outcome",
        what_happened: `${Cap(countWord(noOutcome.length))} of ${pieces(n)} ${noOutcome.length === 1 ? "has" : "have"} no outcome on record, so the spend has nothing to compare against.`,
        fix: "Agree on the one number that would make this a go, such as hours saved each month, and record what each piece produced.",
        where: "What each piece produced goes in your pilot log, in the Outcome column. The number that decides it goes in the reason you give on the go or no-go, in week 4.",
        patch: "Week 4: Agree on the number that makes it a go.",
        receipt: noOutcome[0].id,
      });
    }
  }
  return out;
}

/**
 * Where a day falls against a rescue's four weeks, seven days each from the day week 1 starts. A go or
 * no-go can be written at any point, so the receipt and the form both say where in the plan it was written.
 */
export function decisionTiming(week1: string, today: string): { when: "before" | "during" | "after"; week: number | null; words: string } {
  const day = (date: string) => Date.parse(`${date}T12:00:00Z`);
  const days = Math.round((day(today) - day(week1)) / 86_400_000);
  if (days < 0) return { when: "before", week: null, words: "before week 1 of its four-week plan began" };
  if (days > 27) return { when: "after", week: null, words: "after the four weeks of its plan" };
  const week = Math.min(4, Math.floor(days / 7) + 1);
  return { when: "during", week, words: `in week ${week} of its four-week plan` };
}

/** The whole report: facts, breaks, four weeks with dates and owners, the headline, and what happens next. */
export function rescueReport(rescue: RescueRecord, receipts: Receipt[], preset: Preset, now: string, timeZone: string, decided: Decided = {}): Report {
  const today = todayIn(now, timeZone);
  const facts = pilotFacts(rescue, receipts, today);
  const breaks = breaksOf(rescue, receipts, preset, facts, rescue.started ? todayIn(rescue.started.at, timeZone) : undefined);
  // Week 1 starts the day the rescue starts. Before then, the draft dates it from today.
  const first = rescue.started?.week1 ?? today;
  const owners = rescue.owners ?? [];
  const weeks: PlanWeek[] = WEEKS.map((base, index) => {
    const week = (index + 1) as 1 | 2 | 3 | 4;
    const fixes = breaks.filter((b) => b.week === week).map((b) => ({ id: b.id, fix: b.fix, where: b.where, ...(b.fixed ? { fixed: b.fixed } : {}) }));
    const from = addDays(first, index * 7);
    // With no log, weeks 2 and 4 can't say what's missing yet. They say that, instead of saying nothing is.
    const detail = !rescue.log && NO_LOG_DETAIL[week] ? NO_LOG_DETAIL[week]! : base.detail;
    return { week, goal: base.goal, detail, fixes, done_when: base.done_when, from, to: weekEnd(from), owner: owners[index] ?? rescue.pilot.lead };
  });

  const n = breaks.length;
  const verdict = n ? `Not yet known. It broke in ${countWord(n)} ${plural(n, "place", "places")}.` : "Ready for a decision. Nothing on record is missing.";
  const because: string[] = [];
  const quiet = facts.days_quiet;
  let spendWords = "";
  const partial = !rescue.spend && facts.log_total.from < facts.log_total.of;
  if (facts.spent) spendWords = `${partial ? "at least " : ""}${dollars(facts.spent.cents)}${facts.budget_cents !== null ? ` against a ${dollars(facts.budget_cents)} budget` : ""}`;
  if (quiet !== null && quiet >= 0) {
    const lead = quiet >= preset.stall_days ? `It went quiet ${countWordOrNumber(quiet)} ${plural(quiet, "day", "days")} ago` : `It was last touched ${countWordOrNumber(quiet)} ${plural(quiet, "day", "days")} ago`;
    because.push(spendWords ? `${lead}, after spending ${spendWords}.` : `${lead}.`);
  } else if (spendWords) because.push(`It spent ${spendWords}.`);
  if (rescue.log && receipts.length) because.push(receipts.length === 1 ? "Nobody signed its one piece of work." : `Nobody signed any of its ${countWord(receipts.length)} pieces of work.`);
  else if (!rescue.log) because.push("No pilot log was brought in, so its work isn't on record.");

  // What happens next is the first break still open, owned by whoever owns its week and due on that week's last day.
  // Before the rescue starts, that is starting it.
  const open = breaks.find((b) => !b.fixed);
  const week = weeks[(open?.week ?? 4) - 1];
  // A signed go or no-go is the answer. Until then the answer is how broken the trail is.
  const signed = decided.signed;
  const sentence = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`);
  return {
    facts,
    breaks,
    weeks,
    verdict: signed ? (signed.choice === "go" ? "Yes. The decision is go." : signed.choice === "no_go" ? "No. The decision is no-go." : "Decided.") : verdict,
    because: signed ? `${signed.by} signed the decision on ${shortDate(todayIn(signed.at, timeZone))}.${signed.why ? ` ${sentence(signed.why)}` : ""}` : because.join(" "),
    ...(signed ? { decision: signed } : {}),
    ...(!signed && decided.open ? { pending: decided.open } : {}),
    ...(!signed && decided.withdrawn ? { lapsed: decided.withdrawn } : {}),
    next: { action: open?.fix ?? "Write the go or no-go.", owner: week.owner, by: week.to },
    started: !!rescue.started,
    fixed: breaks.filter((b) => b.fixed).length,
  };
}

const countWordOrNumber = (n: number) => (n <= 10 ? String(n) : n.toLocaleString("en-US"));
