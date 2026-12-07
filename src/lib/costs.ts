// What AI work cost and what it bought. Pure calculation in whole cents, so the totals on the tape always add
// up. A missing cost is never counted as $0, and people's hours are never turned into dollars.
import { moneyFromCents } from "./format";
import { dayIn } from "./week";
import { isGap, withdrawnAfterSigning, type Cost, type Outcome, type Receipt } from "./types";

export type Period = "week" | "days30" | "all";
export type GroupBy = "outcome" | "team" | "kind" | "agent" | "tool";
export type TapeItem = { id: string; title: string; cents: number };
export type TapeGroup = { key: string; label: string; items: TapeItem[]; cents: number; eachCents: number };
export type CostReport = {
  count: number;
  /** How many of the counted outcomes rest on rough numbers. */
  rough: number;
  cents: number;
  eachCents: number;
  /** The middle outcome, so one huge bill can't hide what's typical. */
  typicalCents: number;
  /** The one bill that's most of the total, if there is one. */
  biggest: TapeItem | null;
  groups: TapeGroup[];
  first: string | null;
  last: string | null;
  open: { cents: number; count: number; unknown: number };
  noOutcome: TapeItem[];
  /** Signed, then taken back. The money was still spent, so it stays on the page, and it isn't an outcome. */
  pulled: { id: string; title: string; cents: number | null }[];
  unknownCost: { id: string; title: string }[];
  hours: number;
  /** Grouped by tool, a receipt made with more than one tool counts once under each. This many did. */
  overlap: number;
  /** What each AI agent filed in the period, by the name it reported. Work filed by a person isn't here. */
  agents: AgentTally[];
};

export type AgentTally = { agent: string; filed: number; signed: number; open: number; withdrawn: number; costKnown: number; cents: number };

const OUTCOME_WORD: Record<NonNullable<Outcome["type"]>, string> = { number: "Numbers", deliverable: "Deliverables", decision: "Decisions" };

const toCents = (usd: number) => Math.round(usd * 100);

export const COST_PARTS = ["total_usd", "tokens", "tool_fees_usd", "hours"] as const;

/** What was signed, with whatever was added after signing filling in the parts that were blank. Null if no part is known. */
export function costOf(receipt: Receipt): Cost | null {
  let known: Cost | null = isGap(receipt.cost) ? null : receipt.cost;
  for (const addendum of receipt.addenda ?? []) {
    if (addendum.field !== "cost") continue;
    const added = addendum.value as Cost;
    known = { ...added, ...known, rough: !!known?.rough || !!added.rough, private: known?.private ?? added.private };
  }
  return known && COST_PARTS.some((part) => known[part] !== undefined) ? known : null;
}

function outcomeOf(receipt: Receipt): Outcome | null {
  const added = (receipt.addenda ?? []).filter((addendum) => addendum.field === "outcome").at(-1);
  if (added) return added.value as Outcome;
  return receipt.outcome && !isGap(receipt.outcome) ? receipt.outcome : null;
}

const whenDone = (receipt: Receipt) => (receipt.status === "stamped" && receipt.stamp ? receipt.stamp.stamped_at : receipt.created_at);

function inPeriod(receipt: Receipt, period: Period, now: string, timeZone: string, week?: { start: string; end: string }) {
  if (period === "all") return true;
  const day = dayIn(whenDone(receipt), timeZone);
  if (period === "week") return !!week && day >= week.start && day <= week.end;
  return Date.parse(now) - Date.parse(whenDone(receipt)) <= 30 * 86400000;
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

export function costReport(
  receipts: Receipt[],
  options: { period: Period; by: GroupBy; now: string; timeZone: string; week?: { start: string; end: string }; kindLabels: Record<string, string> },
): CostReport {
  const live = receipts.filter((receipt) => receipt.provenance === "live");
  const done = live.filter((receipt) => (receipt.status === "stamped" || receipt.status === "recorded") && inPeriod(receipt, options.period, options.now, options.timeZone, options.week));

  const counted: { receipt: Receipt; item: TapeItem; outcome: Outcome; rough: boolean }[] = [];
  const noOutcome: TapeItem[] = [];
  const pulled: CostReport["pulled"] = [];
  const unknownCost: { id: string; title: string }[] = [];
  let hours = 0;
  for (const receipt of done) {
    const cost = costOf(receipt);
    const outcome = outcomeOf(receipt);
    if (cost?.hours) hours += cost.hours;
    if (withdrawnAfterSigning(receipt)) {
      pulled.push({ id: receipt.id, title: receipt.work.title, cents: cost?.total_usd === undefined ? null : toCents(cost.total_usd) });
      continue;
    }
    // Fees are one part of a total, so they never stand in for it. Blank dollars are unknown, never zero.
    if (cost?.total_usd === undefined) {
      unknownCost.push({ id: receipt.id, title: receipt.work.title });
      continue;
    }
    const item = { id: receipt.id, title: receipt.work.title, cents: toCents(cost.total_usd) };
    if (outcome) counted.push({ receipt, item, outcome, rough: !!cost.rough });
    else noOutcome.push(item);
  }

  // Most groupings put a receipt in one place. By tool, it goes under every tool it was made with.
  const labelsOf = ({ receipt, outcome }: (typeof counted)[number]): string[] => {
    if (options.by === "outcome") return [outcome.type ? OUTCOME_WORD[outcome.type] : "No type named"];
    if (options.by === "team") return [receipt.work.team?.trim() || "No team named"];
    if (options.by === "agent") return [receipt.work.filed_by?.agent?.trim() || "Filed by a person"];
    if (options.by === "tool") {
      const tools = isGap(receipt.made_with) ? [] : [...new Set(receipt.made_with.map((tool) => tool.tool.trim()).filter(Boolean))];
      return tools.length ? tools : ["No tool named"];
    }
    return [options.kindLabels[receipt.work.kind] ?? receipt.work.kind];
  };
  const grouped = new Map<string, TapeItem[]>();
  let overlap = 0;
  for (const entry of counted) {
    const labels = labelsOf(entry);
    if (labels.length > 1) overlap += 1;
    for (const label of labels) grouped.set(label, [...(grouped.get(label) ?? []), entry.item]);
  }
  const groups = [...grouped.entries()]
    .map(([label, items]) => {
      const cents = items.reduce((sum, item) => sum + item.cents, 0);
      return { key: label, label, items, cents, eachCents: Math.round(cents / items.length) };
    })
    .sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));

  const cents = counted.reduce((sum, entry) => sum + entry.item.cents, 0);
  const sorted = [...counted].sort((a, b) => b.item.cents - a.item.cents);
  const biggest = counted.length >= 3 && sorted[0].item.cents * 2 > cents ? sorted[0].item : null;
  const days = counted.map((entry) => dayIn(whenDone(entry.receipt), options.timeZone)).sort();

  const open = live.filter((receipt) => receipt.status === "waiting" || receipt.status === "needs_fix");
  const agents = new Map<string, AgentTally>();
  for (const receipt of live) {
    const agent = receipt.work.filed_by?.agent?.trim();
    if (!agent || !inPeriod(receipt, options.period, options.now, options.timeZone, options.week)) continue;
    const tally = agents.get(agent) ?? { agent, filed: 0, signed: 0, open: 0, withdrawn: 0, costKnown: 0, cents: 0 };
    tally.filed += 1;
    if (receipt.withdrawn || receipt.status === "withdrawn") tally.withdrawn += 1;
    else if (receipt.status === "stamped" || receipt.status === "recorded") tally.signed += 1;
    else tally.open += 1;
    const total = costOf(receipt)?.total_usd;
    if (total !== undefined) {
      tally.costKnown += 1;
      tally.cents += toCents(total);
    }
    agents.set(agent, tally);
  }

  const openKnown = open.map((receipt) => costOf(receipt)?.total_usd).filter((total): total is number => total !== undefined);

  return {
    count: counted.length,
    rough: counted.filter((entry) => entry.rough).length,
    cents,
    eachCents: counted.length ? Math.round(cents / counted.length) : 0,
    typicalCents: median(counted.map((entry) => entry.item.cents)),
    biggest,
    groups,
    first: days[0] ?? null,
    last: days.at(-1) ?? null,
    open: { cents: openKnown.reduce((sum, total) => sum + toCents(total), 0), count: open.length, unknown: open.length - openKnown.length },
    noOutcome,
    pulled,
    unknownCost,
    hours,
    overlap: options.by === "tool" ? overlap : 0,
    agents: [...agents.values()].sort((a, b) => b.filed - a.filed || a.agent.localeCompare(b.agent)),
  };
}

/** Always two decimals: a register tape doesn't round off. */
/** Whole cents in, and the same words out as every other amount in Inkfast: $30, or $13.33. */
export const dollars = moneyFromCents;
