// Stall and spend alerts. Pure calculation from the data and the policy in force: nothing here is stored,
// so change the policy and the alerts change with it. They belong to the desk and never reach a verify page.
import { missingBehind, missingWords } from "./backing";
import { money, plural } from "./format";
import { exceptionsOf } from "./outcome";
import { dayIn } from "./week";
import { isGap, withdrawnAfterSigning, type Preset, type Receipt } from "./types";

export type Alert = { kind: "stall"; days: number; note: string } | { kind: "spend"; over: number; note: string } | { kind: "thin"; note: string } | { kind: "moved"; note: string } | { kind: "lapsed"; note: string };

const DAY = 86400000;

/** Whole days between two moments. A partial day doesn't count. */
const daysBetween = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / DAY);

/** Open work nobody has touched for as long as the policy allows. Signed and withdrawn work can't stall. */
export function stallOf(receipt: Receipt, lastTouched: string | undefined, now: string, preset: Preset): Alert | null {
  if (receipt.provenance !== "live" || (receipt.status !== "waiting" && receipt.status !== "needs_fix")) return null;
  const days = daysBetween(lastTouched ?? receipt.created_at, now);
  if (days < preset.stall_days) return null;
  return { kind: "stall", days, note: `Stalled for ${days} ${plural(days, "day", "days")}. ${preset.name} flags after ${preset.stall_days}.` };
}

/** Open work is held to the policy in force. Signed paper keeps the budget it was signed under. */
export function spendOf(receipt: Receipt): Alert | null {
  // Blank dollars can't be over anything, and withdrawn work has its own line.
  if (withdrawnAfterSigning(receipt) || isGap(receipt.cost) || receipt.cost.budget_usd === undefined || receipt.cost.total_usd === undefined) return null;
  const cents = Math.round(receipt.cost.total_usd * 100) - Math.round(receipt.cost.budget_usd * 100);
  if (cents <= 0) return null;
  return { kind: "spend", over: cents / 100, note: `${money(cents / 100)} over its ${money(receipt.cost.budget_usd)} budget` };
}

/** Signed work with nothing on record behind it: no sources, no checks, or neither. The signature still stands. */
export function thinOf(receipt: Receipt): Alert | null {
  if (receipt.provenance !== "live" || receipt.status !== "stamped" || withdrawnAfterSigning(receipt)) return null;
  const words = missingWords(missingBehind(receipt));
  return words ? { kind: "thin", note: `Signed with no ${words} on record` } : null;
}

/** Signed work with a source file that changed on this computer after signing. */
export function movedOf(receipt: Receipt): Alert | null {
  if (receipt.status !== "stamped" || withdrawnAfterSigning(receipt)) return null;
  return (receipt.addenda ?? []).some((addendum) => addendum.field === "source_changed") ? { kind: "moved", note: "A source changed after signing" } : null;
}

/** Signed work whose approved exception has run out. It counts as a fail until someone renews it. */
export function lapsedOf(receipt: Receipt, today: string): Alert | null {
  if (receipt.status !== "stamped" || withdrawnAfterSigning(receipt)) return null;
  return exceptionsOf(receipt, today).some((exception) => !exception.current) ? { kind: "lapsed", note: "An approved exception ran out" } : null;
}

export type DeskAlerts = Record<string, Alert[]>;

export function alertsFor(receipts: Receipt[], lastTouched: Map<string, string>, now: string, preset: Preset, timeZone = "UTC"): DeskAlerts {
  const out: DeskAlerts = {};
  const today = dayIn(now, timeZone);
  for (const receipt of receipts) {
    const found = [stallOf(receipt, lastTouched.get(receipt.id), now, preset), spendOf(receipt), thinOf(receipt), movedOf(receipt), lapsedOf(receipt, today)].filter((alert): alert is Alert => alert !== null);
    if (found.length) out[receipt.id] = found;
  }
  return out;
}

/** Home's line about signed work with nothing on record behind it. */
export function thinLine(alerts: DeskAlerts) {
  const thin = Object.values(alerts).flat().filter((alert) => alert.kind === "thin").length;
  if (!thin) return "";
  const count = thin === 1 ? "One" : thin === 2 ? "Two" : thin === 3 ? "Three" : String(thin);
  return `${count} signed ${plural(thin, "receipt is", "receipts are")} missing ${plural(thin, "its", "their")} sources or checks. The note on ${plural(thin, "it", "each")} says which.`;
}

/** The one line on Home. */
export function alertLine(alerts: DeskAlerts) {
  const all = Object.values(alerts).flat();
  const stalled = all.filter((alert) => alert.kind === "stall").length;
  const over = all.filter((alert) => alert.kind === "spend").length;
  const count = (n: number) => (n === 1 ? "One" : n === 2 ? "Two" : n === 3 ? "Three" : String(n));
  const stallWords = stalled ? `${count(stalled)} ${plural(stalled, "has", "have")} stalled` : "";
  const spendWords = over ? `${count(over)} went over budget` : "";
  if (stallWords && spendWords) return `${stallWords}, and ${spendWords[0].toLowerCase()}${spendWords.slice(1)}.`;
  return stallWords || spendWords ? `${stallWords || spendWords}.` : "";
}
