import { veiledChecks } from "./sealing.mjs";
import { isGap, type Addendum, type PublicReceipt, type Receipt } from "./types";

/**
 * Builds what a verify link may show. Runs on the server, and private values are removed from the
 * object, so they never reach the visitor's browser in any form. Hashes stay, salts are never in here.
 */
export function redact(receipt: Receipt): PublicReceipt {
  // A file's path on the company's computer never leaves it. The verify page says a file was fingerprinted, not where.
  const sources = isGap(receipt.sources) ? receipt.sources : receipt.sources.filter((source) => !source.private).map(({ local, ...source }) => (local ? (local.not_read ? { ...source, on_network: true as const } : { ...source, on_computer: true as const }) : source));
  const hiddenSources = isGap(receipt.sources) ? [] : receipt.sources.filter((source) => source.private);
  const costHidden = !isGap(receipt.cost) && receipt.cost.private;
  const outcomeHidden = !isGap(receipt.outcome) && !!receipt.outcome?.private;
  const outputHidden = !!receipt.work.output?.private;
  // What an agent was asked is never shown on a verify link. The seal still covers it.
  const { output, asked, account, ...work } = receipt.work;
  const addenda = receipt.addenda?.map((addendum): Addendum | Omit<Addendum, "value"> => {
    if (!(addendum.value as { private?: boolean }).private) return addendum;
    const { value: _value, ...rest } = addendum;
    return rest;
  });

  return {
    ...receipt,
    work: outputHidden || !output ? work : { ...work, output },
    sources,
    // Private evidence keeps only that it's there, who attached it and when. It still counts toward a pass.
    checks: veiledChecks(receipt.checks) as Receipt["checks"],
    cost: costHidden ? null : receipt.cost,
    outcome: outcomeHidden ? null : receipt.outcome,
    addenda,
    redacted: {
      sources: hiddenSources.length,
      sources_checked: hiddenSources.filter((source) => source.checked).length,
      cost: costHidden,
      outcome: outcomeHidden,
      output: outputHidden,
      evidence: isGap(receipt.checks) ? 0 : receipt.checks.flatMap((check) => check.evidence ?? []).filter((piece) => piece.private === true).length,
      asked: asked !== undefined,
      account: account !== undefined,
    },
  };
}
