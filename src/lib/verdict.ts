import { countWord, money, plural } from "./format";
import { isGap, withdrawnAfterSigning, type Receipt } from "./types";

export type Verdict = {
  answer: string;
  detail: string;
  waiting: Receipt[];
  needsFix: Receipt[];
  stamped: Receipt[];
  /** Signed, then taken back. Not good work any more, and not hidden either. */
  pulled: Receipt[];
  /** Taken back before anyone signed it, this week. Not open, not signed, and not hidden either. */
  dropped: Receipt[];
  overBudget: Receipt[];
};

const openSentence = (waiting: number, fix: number, withdrawn: number) => {
  const wait = waiting
    ? `${countWord(waiting)} ${plural(waiting, "receipt waits", "receipts wait")} for your stamp`
    : "";
  const repair = fix ? `${countWord(fix)} ${plural(fix, "needs", "need")} a fix` : "";
  if (wait && repair) return `${wait}, and ${repair.toLowerCase()}.`;
  if (wait) return `${wait}.`;
  if (repair) return `${countWord(fix)} ${plural(fix, "receipt needs", "receipts need")} a fix.`;
  // With withdrawn work in the week, "every receipt is stamped" would be untrue.
  return withdrawn ? "Nothing is waiting for your stamp." : "Every receipt this week is stamped.";
};

export function verdictFor(week: Receipt[]): Verdict {
  const pulled = week.filter(withdrawnAfterSigning);
  const stamped = week.filter((r) => r.status === "stamped" && !withdrawnAfterSigning(r));
  const waiting = week.filter((r) => r.status === "waiting");
  const needsFix = week.filter((r) => r.status === "needs_fix");
  const overBudget = week.filter((r) => overBudgetBy(r) > 0);
  const dropped = week.filter((r) => r.status === "withdrawn");
  // The week's answer is about what happened. Work that went out unsigned did go out, so withdrawing it
  // afterwards doesn't turn the answer back to yes. The answer says it was withdrawn.
  const escaped = week.filter((r) => r.status !== "stamped" && r.status !== "recorded" && r.work.delivered_to);
  const takenBack = escaped.filter((r) => r.status === "withdrawn").length;
  const afterwards =
    takenBack === 0
      ? ""
      : takenBack === escaped.length
        ? ` ${escaped.length === 1 ? "It was" : "They were"} withdrawn afterwards.`
        : ` ${countWord(takenBack)} ${takenBack === 1 ? "was" : "were"} withdrawn afterwards.`;

  const answer = escaped.length
    ? `No. ${countWord(escaped.length)} unsigned ${plural(escaped.length, "piece", "pieces")} of work went out.${afterwards}`
    : "Yes. Nothing risky went out unsigned.";

  // When everything that went out was taken back and nothing waits, the No is a record, not a to-do. Say so.
  // Once everything that went out was taken back, the No can't change this week, so say that. If nothing else waits, say there's nothing more to do.
  const allTakenBack = escaped.length > 0 && takenBack === escaped.length;
  const stays = "The answer stays no for this week, because it did go out. Next week starts fresh.";
  const detail = !allTakenBack
    ? openSentence(waiting.length, needsFix.length, pulled.length + dropped.length)
    : waiting.length === 0 && needsFix.length === 0
      ? `Nothing is waiting for your stamp, and nothing more needs doing: what went out was withdrawn. ${stays}`
      : `${openSentence(waiting.length, needsFix.length, pulled.length + dropped.length)} ${stays}`;
  return { answer, detail, waiting, needsFix, stamped, pulled, dropped, overBudget };
}

export function overBudgetBy(receipt: Receipt): number {
  if (isGap(receipt.cost) || receipt.cost.budget_usd === undefined || receipt.cost.total_usd === undefined) return 0;
  return Math.max(0, receipt.cost.total_usd - receipt.cost.budget_usd);
}

export const overBudgetNote = (receipt: Receipt) => {
  if (isGap(receipt.cost) || receipt.cost.budget_usd === undefined) return "";
  return `${money(overBudgetBy(receipt))} over its ${money(receipt.cost.budget_usd)} budget`;
};
