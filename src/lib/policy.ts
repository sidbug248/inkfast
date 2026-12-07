// What policy decides, as plain calculation with no storage. Policy sets the tier, the status and the
// budget of open work on every read. A receipt has no say in any of them.
import { isGap, type Check, type Cost, type Gap, type Preset, type Receipt, type Source, type Status, type TierLevel } from "./types";

const KIND_SENTENCE: Record<string, string> = {
  internal_briefing: "Internal briefings",
  social_copy: "Social media copy",
  customer_newsletter: "Customer newsletters",
  internal_analysis: "Internal analysis",
  market_research: "Market research",
  vendor_review: "Vendor and contract reviews",
  financial_forecast: "Financial forecasts",
  customer_guidance: "Guidance for customers",
  client_deliverable: "Client deliverables",
  pricing_change: "Pricing changes",
  test: "Test receipts",
};

const LEVEL_RANK: Record<TierLevel, number> = { low: 0, medium: 1, high: 2 };

/** The longest reason a signer can give for an exception. */
export const REASON_MAX = 500;

/** Above zero: a is more cautious than b. */
export const compareLevels = (a: TierLevel, b: TierLevel) => LEVEL_RANK[a] - LEVEL_RANK[b];

const ruleSentence = (kind: string, level: TierLevel) =>
  kind === NOT_SURE ? "Nobody has said what kind of work this is yet, so it counts as high risk." :
  `${KIND_SENTENCE[kind] ?? "This work"} is ${level} risk.`
    .replace(/^(.*s) is /, "$1 are ")
    .replace("Internal analysis are", "Internal analysis is")
    .replace("Market research are", "Market research is");

/**
 * Someone doesn't know yet. No policy lists it, so it counts as high risk, and not knowing never buys less
 * checking. The first real kind may lower it, and from then on a change of kind can't.
 */
export const NOT_SURE = "not_sure";

/** A kind the policy has never heard of gets the most checking, never the least. */
export const levelFor = (kind: string, preset: Preset): TierLevel => preset.kinds[kind] ?? "high";

/** An AI agent's stated risk, from the draft it filed. Policy lets it raise the tier, never lower it. */
export type StatedRisk = { agent: string; suggested_risk?: TierLevel };

/** The level policy gives this work: the kind's level, or the agent's stated risk if that is higher. */
export const raisedLevel = (kind: string, preset: Preset, stated?: StatedRisk): TierLevel => {
  const level = levelFor(kind, preset);
  return stated?.suggested_risk && compareLevels(stated.suggested_risk, level) > 0 ? stated.suggested_risk : level;
};

export function tierFor(kind: string, preset: Preset, stated?: StatedRisk) {
  const level = levelFor(kind, preset);
  const raised = raisedLevel(kind, preset, stated);
  if (raised === level) return { level, set_by: "policy" as const, policy: preset.id, rule: ruleSentence(kind, level) };
  // Policy's own rule: an agent may ask for more checking than the kind needs, never less.
  return {
    level: raised,
    set_by: "policy" as const,
    policy: preset.id,
    rule: `${ruleSentence(kind, level)} ${stated!.agent}, the AI agent that filed it, said it's ${raised} risk, so it's treated as ${raised}. An agent can raise a tier, never lower it.`,
    raised_by: stated!.agent,
  };
}

/**
 * What stands in the way of a signature, in plain words. excepted: checks the signer is approving as exceptions,
 * which then don't stand in the way.
 */
export function blockersOf(checks: Check[] | Gap, sources: Source[] | Gap, level: TierLevel, preset: Preset, excepted: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  if (!isGap(checks)) {
    for (const check of checks) {
      if (excepted.has(check.name)) continue;
      if (check.result === "failed") out.push(check.note ? (/[.!?]$/.test(check.note) ? check.note : `${check.note}.`) : `Failed check: ${check.name}.`);
      if (check.result === "not_run") out.push(`Not run yet: ${check.name}.`);
    }
  }
  // "Every source is checked" can't be true of sources nobody wrote down.
  if (isGap(sources) && preset.tiers[level].sources_checked) out.push("Nobody recorded the sources, and this work needs them checked.");
  if (!isGap(sources)) {
    const unchecked = sources.filter((source) => !source.checked);
    // Once something is already wrong, unchecked sources are worth saying out loud even where policy doesn't require them.
    if (unchecked.length && (preset.tiers[level].sources_checked || out.length)) {
      out.push(`Not checked yet: ${unchecked.map((source) => source.title).join(", ")}.`);
    }
  }
  return out;
}

export function statusFor(blockers: string[], level: TierLevel, preset: Preset): Status {
  if (blockers.length) return "needs_fix";
  return preset.tiers[level].signature === "none" ? "recorded" : "waiting";
}

/** What's stored, plus what policy says about it right now. This is the only way to read a receipt. */
export function project(stored: Partial<Receipt> & Pick<Receipt, "id" | "work" | "provenance" | "sources" | "checks" | "cost">, state: "open" | "stamped" | "withdrawn", preset: Preset): Receipt {
  const base = stored as Receipt;
  if (state === "stamped") return base;
  if (stored.provenance === "rebuilt") {
    // Today's tier comes from policy and the kind of work, exactly as for live work. What was missing when the
    // pilot ran stays in sight beside it, so the fix never hides the break.
    const whenItRan: Gap = isGap(stored.risk_tier) ? stored.risk_tier : { missing: true, reason: "The pilot ran without a policy, so nobody set a tier." };
    const rebuilt = stored.rebuilt
      ? { ...stored.rebuilt, tier_when_it_ran: whenItRan }
      : { rescue: "", from: "records" as const, row: null, dated: null, origins: {}, tier_when_it_ran: whenItRan, kind: { how: "not_said" as const }, claims: {}, files: [] };
    return { ...base, status: "needs_fix", risk_tier: tierFor(stored.work.kind, preset), approved_by: stored.approved_by ?? null, stamp: null, rebuilt };
  }
  const tier = tierFor(stored.work.kind, preset, stored.work.filed_by);
  const cost: Cost | Gap = isGap(stored.cost) ? stored.cost : { ...stored.cost, budget_usd: preset.spend_budget_usd };
  if (state === "withdrawn") return { ...base, status: "withdrawn", risk_tier: tier, cost, approved_by: null, stamp: null };
  const stops = blockersOf(stored.checks, stored.sources, tier.level, preset);
  return { ...base, status: statusFor(stops, tier.level, preset), risk_tier: tier, cost, approved_by: null, stamp: null };
}

/** What stands between this receipt and a signature. Stamped work has nothing left in the way. */
export function blockers(receipt: Receipt, preset: Preset): string[] {
  if (receipt.status === "stamped" || isGap(receipt.risk_tier)) return [];
  return blockersOf(receipt.checks, receipt.sources, receipt.risk_tier.level, preset);
}

type Person = { name: string; can_sign: boolean };

const NO_MAKER = "Nobody recorded who made this, so a named approver has to sign it.";

/** Whether this person may sign this receipt under this policy, and if not, why not. */
export function signingProblem(receipt: Receipt, approver: string, people: Person[], preset: Preset): string | null {
  const person = people.find((p) => p.name === approver);
  if (!person) return `${approver || "That name"} isn't on your list of people.`;
  if (isGap(receipt.risk_tier)) return "This receipt has no risk tier yet, so nobody can sign it.";
  const maker = receipt.work.made_by?.name;
  // A go or no-go ends a pilot or keeps it going. One person can't both write it and sign it off.
  if (receipt.work.decides && maker === approver) return `A go or no-go needs a second person. ${maker} wrote it, so someone else signs it.`;
  switch (preset.tiers[receipt.risk_tier.level].signature) {
    case "named":
      return person.can_sign ? null : `${approver} isn't a named approver. This work needs one.`;
    // The rule depends on who made it. With no maker on record, only a named approver can answer for it,
    // so leaving this blank can't dodge a second person.
    case "other":
      if (!maker) return person.can_sign ? null : NO_MAKER;
      return maker === approver ? "Someone other than the maker has to sign this." : null;
    case "maker":
      if (!maker) return person.can_sign ? null : NO_MAKER;
      return maker !== approver ? `The maker signs this, and that's ${maker}.` : null;
    default:
      return null;
  }
}

export type Move = { id: string; title: string; from: TierLevel; to: TierLevel };

/** Which open receipts would change tier if the policy changed. */
export function movesBetween(open: { id: string; title: string; kind: string; stated?: StatedRisk }[], from: Preset, to: Preset): Move[] {
  return open
    .map((r) => ({ id: r.id, title: r.title, from: raisedLevel(r.kind, from, r.stated), to: raisedLevel(r.kind, to, r.stated) }))
    .filter((move) => move.from !== move.to);
}
