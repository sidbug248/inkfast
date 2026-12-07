import { sentences } from "./format";
import { isFinished, isStep, type Receipt } from "./types";

/** How many tickets hang on the rail before the rest fold into one "+N more" ticket. */
export const RAIL_LIMIT = 15;

export type Rail = { shown: Receipt[]; folded: Receipt[] };

/**
 * What hangs on the rail. Open receipts in their order, up to the limit. Past it, the last slot
 * becomes a "+N more" ticket that opens the rest, so the rail never grows past a glance.
 */
export function railTickets(open: Receipt[], expanded: boolean, limit = RAIL_LIMIT): Rail {
  if (expanded || open.length <= limit) return { shown: open, folded: [] };
  return { shown: open.slice(0, limit - 1), folded: open.slice(limit - 1) };
}

/** The line under a receipt's title on Home: its team, then who owns the fix or who made it. Each part is optional. */
export function workLine(receipt: Receipt) {
  const fixOwner = receipt.status === "needs_fix" && isStep(receipt.next) ? receipt.next.owner : null;
  const maker = receipt.work.made_by?.name;
  const agent = receipt.work.filed_by?.agent;
  return sentences(receipt.work.team, agent && `Filed by ${agent}, an AI agent`, fixOwner ? `${fixOwner} owns the fix` : maker && `Made by ${maker}`, isFinished(receipt.next) && "Finished");
}

/** The stamped receipts on the spike, newest signature on top. */
export function spikeOrder(stamped: Receipt[]): Receipt[] {
  const at = (receipt: Receipt) => (receipt.stamp ? Date.parse(receipt.stamp.stamped_at) : 0);
  // Real work sits in front of tests, so a test never covers a real receipt's note.
  const test = (receipt: Receipt) => (receipt.work?.kind === "test" ? 1 : 0);
  return [...stamped].sort((a, b) => test(a) - test(b) || at(b) - at(a));
}
