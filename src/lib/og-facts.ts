import { missingBehind, missingWords } from "./backing";
import { isGap, type PublicReceipt } from "./types";
import type { VerifyResult } from "./verification";
import { tallyOf, tallyWords } from "./outcome";

export type OgFacts = {
  title: string;
  company: string;
  signed: string;
  tier: string | null;
  checks: string | null;
  mark: string | null;
  date: string | null;
  digest: string | null;
  /** The words where a seal would be, when there's no seal to trust. */
  noSeal: string;
};


/** Every character the bundled typeface can draw. Checked against the font file by a test. */
const NOT_DRAWABLE = /[^\u0020-\u007E\u00A0-\u00AC\u00AE-\u00B4\u00B6-\u0107\u010A-\u0113\u0116-\u011B\u011E-\u0123\u0126-\u0127\u012A-\u012B\u012E-\u0133\u0136-\u0137\u0139-\u013E\u0141-\u0148\u0150-\u0155\u0158-\u015B\u015E-\u0165\u016A-\u016B\u016E-\u017E\u2013-\u2014\u2018-\u2019\u201C-\u201D\u2022\u2026\u20AC]+/gu;

/**
 * The image renderer asks Google for any letter its font lacks, and a public CDN for any emoji, sending the
 * character itself. Words from a receipt must never leave this computer that way, so anything the bundled
 * typeface can't draw becomes an ellipsis here, before the renderer sees it. The verify page shows it in full.
 */
export function drawable(text: string, ifNothingLeft = "") {
  const clean = text.normalize("NFC").replace(NOT_DRAWABLE, "\u2026").trim();
  return clean.replace(/[\u2026\s]/gu, "") ? clean : ifNothingLeft;
}

/**
 * The words on a verify link's preview image. Built only from the redacted receipt, so a pasted
 * link can never unfurl a private source, cost or outcome into a chat.
 */
export function ogFacts(receipt: PublicReceipt, company: string, result?: VerifyResult, timeZone = "America/New_York", today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date())): OgFacts {
  const dateWords = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone }).format(new Date(value));
  const signer = receipt.status === "stamped" && receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  const checks = isGap(receipt.checks) ? [] : receipt.checks;
  const tally = tallyOf(receipt, today);
  // A preview can't vouch for what the recheck just failed, and it says so instead of showing a seal.
  const changed = result?.state === "changed";
  // A link whose fingerprint isn't this receipt's was made for something else. The page says no, so the preview does.
  const wrongLink = result?.state === "wrong";
  const failed = changed || wrongLink;
  const withdrawn = result?.state === "withdrawn";
  const noSeal = failed || withdrawn;
  return {
    noSeal: failed ? "Does not match" : withdrawn ? "Withdrawn" : "Not stamped yet",
    title: `${receipt.work.kind === "test" ? "Test receipt: " : ""}${drawable(receipt.work.title, "A receipt")}`,
    company: drawable(company, "A company"),
    signed: wrongLink
      ? "No. This isn't the receipt you were sent."
      : changed
      ? "No. This receipt changed after it was signed."
      : withdrawn
        ? result?.state === "withdrawn" && result.afterSigning
          ? "No. This work was withdrawn after it was signed."
          : "No. This work was withdrawn. Nobody signed it."
        : signer
      ? drawable(`Signed by ${signer.name}${signer.role ? `, ${signer.role}` : ""}, on ${dateWords(signer.at)}.`)
      : "Not yet signed. Nobody has approved this work.",
    tier: !isGap(receipt.risk_tier) ? `${receipt.risk_tier.level[0].toUpperCase()}${receipt.risk_tier.level.slice(1)} risk, set by policy` : null,
    checks: checks.length
      ? `Checks: ${tallyWords(tally)}`
      : signer && !noSeal && missingWords(missingBehind(receipt))
        ? `No ${missingWords(missingBehind(receipt))} on record`
        : null,
    mark: receipt.stamp && !noSeal ? drawable(receipt.stamp.mark, "Signed") : null,
    date: receipt.stamp && !noSeal ? dateWords(receipt.stamp.stamped_at) : null,
    digest: noSeal ? null : (receipt.stamp?.digest ?? null),
  };
}
