// What stands behind a signature. A seal proves a receipt hasn't changed since it was signed. It says nothing
// about whether anything was behind the work, so these say that plainly, and a yes never stands over nothing.
import { isGap, type Check, type Gap, type Source } from "./types";

type Backed = { sources: Source[] | Gap; checks: Check[] | Gap; work: { decides?: string }; redacted?: { sources: number } };

export type Missing = { sources: boolean; checks: boolean };

/** Which of sources and checks nobody recorded. Private sources still count: they're there, just not shown. */
export function missingBehind(receipt: Backed): Missing {
  const hidden = receipt.redacted?.sources ?? 0;
  const sources = isGap(receipt.sources) || (receipt.sources.length === 0 && hidden === 0);
  // A go or no-go rests on its rescue report, which it names as its source. It has no checks of its own to run.
  const checks = !receipt.work.decides && (isGap(receipt.checks) || receipt.checks.length === 0);
  return { sources, checks };
}

/** "sources or checks", "sources", "checks", or nothing when both are on record. */
export const missingWords = (missing: Missing) => (missing.sources && missing.checks ? "sources or checks" : missing.sources ? "sources" : missing.checks ? "checks" : "");
