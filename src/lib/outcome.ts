// What each check shows: one of five labels, worked out on every read from what's on the receipt and today's date.
// None of it is stored, so nothing can set its own label. A pass needs evidence: without it, a check is unknown.
import { isGap, type Addendum, type Approval, type Check, type ExceptionRenewal, type Gap } from "./types";

export type CheckLabel = "pass" | "fail" | "exception" | "not_applicable" | "unknown";

export const OUTCOMES: CheckLabel[] = ["pass", "fail", "exception", "not_applicable", "unknown"];
export const OUTCOME_WORD: Record<CheckLabel, string> = { pass: "Pass", fail: "Fail", exception: "Approved exception", not_applicable: "Not applicable", unknown: "Unknown" };

/** The longest an approved exception runs before someone has to look at it again. */
export const EXCEPTION_MAX_DAYS = 365;

type OnReceipt = { status: string; approved_by: Approval | Gap | null; checks: Check[] | Gap; addenda?: (Addendum | Omit<Addendum, "value">)[] };

/** A calendar date a number of days on, as YYYY-MM-DD. */
export function dayAfter(day: string, days = 1) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type Exception = {
  /** The check it's on. */
  check: string;
  /** The last day it holds, or null when it was signed before exceptions had an end date. */
  until: string | null;
  /** It still holds today. */
  current: boolean;
  signer: string;
  /** Why the signer approved it. Always there on an exception chosen for a check. */
  reason?: string;
  renewals: { by: string; at: string; until: string }[];
};

const renewedCheck = (renewal: ExceptionRenewal) => renewal.check;

/**
 * Every approved exception on signed work. A signer can approve a check that's Fail or Unknown as an exception,
 * with a reason and a last day. Each holds through its last day, then counts as a fail until someone renews it.
 * Open work has no exceptions.
 */
export function exceptionsOf(receipt: OnReceipt, today: string): Exception[] {
  if (receipt.status !== "stamped" || isGap(receipt.checks)) return [];
  const approval = receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  if (!approval) return [];
  const checks = receipt.checks;
  const renewalsOf = (check: string) =>
    (receipt.addenda ?? [])
      .filter((addendum): addendum is Addendum => addendum.field === "exception_renewed" && "value" in addendum && renewedCheck(addendum.value as ExceptionRenewal) === check)
      .map((addendum) => ({ by: addendum.by, at: addendum.at, until: (addendum.value as ExceptionRenewal).until }));
  const out: Exception[] = [];
  for (const chosen of approval.exceptions ?? []) {
    if (!checks.some((check) => check.name === chosen.check)) continue;
    const renewals = renewalsOf(chosen.check);
    const until = renewals.at(-1)?.until ?? chosen.until;
    out.push({ check: chosen.check, until, current: today <= until, signer: approval.name, reason: chosen.reason, renewals });
  }
  return out;
}

/** The approved exception on one check, if it has one. */
export const exceptionOn = (receipt: OnReceipt, check: string, today: string) => exceptionsOf(receipt, today).find((exception) => exception.check === check) ?? null;

/** One check's label, and why, when the label alone doesn't say. */
export function outcomeOf(check: Check, receipt: OnReceipt, today: string): { outcome: CheckLabel; why?: string } {
  if (check.result === "not_applicable") return { outcome: "not_applicable" };
  const exception = exceptionOn(receipt, check.name, today);
  if (exception) {
    if (exception.current) return { outcome: "exception" };
    return { outcome: "fail", why: exception.until ? "The approved exception ran out, so this counts as a fail until someone renews it." : "It was signed over before exceptions had a last day, so it counts as a fail until someone renews it with one." };
  }
  if (check.result === "not_run") return { outcome: "unknown", why: "It hasn't been run, so its result is unknown." };
  if (check.result === "failed") return { outcome: "fail" };
  if (check.evidence?.length) return { outcome: "pass" };
  return { outcome: "unknown", why: "It's marked passed, but no evidence is attached, so it counts as unknown." };
}

export type Exceptionable = { name: string; outcome: "fail" | "unknown"; blocking: boolean };

/**
 * The checks on open work that a signer may approve as exceptions: each one that's Fail or Unknown. A failed check,
 * or one not run yet, stops a signature unless it's approved as an exception.
 */
export function exceptionable(checks: Check[] | Gap): Exceptionable[] {
  if (isGap(checks)) return [];
  const names = checks.map((check) => check.name);
  return checks
    .filter((check) => names.indexOf(check.name) === names.lastIndexOf(check.name))
    .map((check) => ({ check, label: outcomeOf(check, { status: "open", approved_by: null, checks }, "").outcome }))
    .filter(({ label }) => label === "fail" || label === "unknown")
    .map(({ check, label }) => ({ name: check.name, outcome: label as "fail" | "unknown", blocking: check.result === "failed" || check.result === "not_run" }));
}

export type Tally = Record<CheckLabel, number>;

export function tallyOf(receipt: OnReceipt, today: string): Tally {
  const tally: Tally = { pass: 0, fail: 0, exception: 0, not_applicable: 0, unknown: 0 };
  if (!isGap(receipt.checks)) for (const check of receipt.checks) tally[outcomeOf(check, receipt, today).outcome] += 1;
  return tally;
}

const COUNT_WORD: Record<CheckLabel, [string, string]> = {
  pass: ["pass", "pass"],
  fail: ["fail", "fail"],
  exception: ["approved exception", "approved exceptions"],
  not_applicable: ["not applicable", "not applicable"],
  unknown: ["unknown", "unknown"],
};

/** "1 pass, 2 unknown", in the labels' own order. */
export function tallyWords(tally: Tally) {
  return OUTCOMES.filter((outcome) => tally[outcome] > 0)
    .map((outcome) => `${tally[outcome]} ${COUNT_WORD[outcome][tally[outcome] === 1 ? 0 : 1]}`)
    .join(", ");
}
