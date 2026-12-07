// The recheck behind every verify link. Runs on each visit, against what's stored right now, with no caching.
import { chainPinProblem, hiddenPaths, leavesOf, recheck } from "@/lib/sealing.mjs";
import type { FieldKey, Receipt } from "@/lib/types";
import type { ChangedField, VerifyResult } from "@/lib/verification";
import { nowOn, replacementsOf } from "./desk";
import { todayIn } from "@/lib/rescue-plan";
import { publicDemo } from "@/lib/network";
import { deskDb } from "./datasets";
import { getSalts } from "./records";
import { watchSourceFiles } from "./sources";
import { findForVerify } from "./view";

const PARTS: Record<string, { field: FieldKey | null; name: string }> = {
  header: { field: "work", name: "the receipt's details" },
  work: { field: "work", name: "what was made" },
  "work.output": { field: "work", name: "the work itself" },
  "work.asked": { field: "work", name: "what the agent was asked" },
  "work.account": { field: "work", name: "what the agent was given, inferred and changed" },
  made_with: { field: "made_with", name: "the tools used" },
  sources: { field: "sources", name: "the sources" },
  risk_tier: { field: "risk_tier", name: "the risk tier" },
  checks: { field: "checks", name: "the checks" },
  approved_by: { field: "approved_by", name: "who signed it" },
  cost: { field: "cost", name: "the cost" },
  outcome: { field: "outcome", name: "the outcome" },
  next: { field: "next", name: "what happens next" },
  seal: { field: "stamp", name: "the stamp" },
  stamp: { field: "stamp", name: "the stamp" },
  hidden: { field: null, name: "what was kept private" },
};

/** What a link says about the chain of things added after signing, when it was copied: how many, and the last one's hash. */
export type ChainPin = { n?: string | null; head?: string | null };

const isPrivate = (value: unknown) => !!(value as { private?: boolean } | null)?.private;

/** Names what changed, from the parts' names only. A value is never read into this. */
function describe(receipt: Receipt, paths: string[]): ChangedField[] {
  const hidden = new Set(hiddenPaths(receipt));
  return paths.map((path) => {
    if (path.startsWith("sources/")) return { field: "sources", name: "a source", private: hidden.has(path) };
    if (path.startsWith("checks/")) return { field: "checks", name: "a piece of evidence", private: hidden.has(path) };
    if (path.startsWith("addenda/")) return { field: null, name: "something added later", private: isPrivate(receipt.addenda?.[Number(path.slice(8))]?.value) };
    return { ...(PARTS[path] ?? { field: null, name: "part of the receipt" }), private: hidden.has(path) };
  });
}

/** How many private things the seal also covered, so "including the 4 hidden here" is true. */
const hiddenCount = (receipt: Receipt) => hiddenPaths(receipt).length + (receipt.addenda ?? []).filter((a) => isPrivate(a.value)).length;

/**
 * The verdict. A link that carries a fingerprint was shared from a signed receipt, so anything else on the
 * other end of it is not what was sent. A malformed fingerprint is a mismatch, never a pass.
 */
function judge(receipt: Receipt, salts: Record<string, string>, pin: string | undefined, chain: ChainPin): VerifyResult {
  const pinned = pin !== undefined;
  if (receipt.status !== "stamped" || !receipt.stamp) {
    if (pinned) return { state: "wrong", link: pin };
    return receipt.status === "withdrawn" ? { state: "withdrawn" } : { state: "unsigned" };
  }
  const { ok, changed } = recheck(receipt, salts);
  if (!ok) return { state: "changed", changes: describe(receipt, changed) };
  if (pinned && pin.toLowerCase() !== receipt.stamp.digest) return { state: "wrong", link: pin };
  // A link that pins the chain catches a record taken off its end, such as a withdrawal, which the seal alone can't.
  const kept = chainPinProblem(receipt.addenda ?? [], chain);
  if (kept === "malformed") return { state: "wrong", link: pin ?? "" };
  if (kept) return { state: "changed", changes: [{ field: null, name: "something added after it was signed, which is now missing", private: false }] };
  // The fingerprint still matches, because what was signed hasn't changed. That's how a link already sent finds this.
  if (receipt.withdrawn) return { state: "withdrawn", afterSigning: true };
  return { state: "ok", pinned, hiddenDetails: hiddenCount(receipt) };
}

/** The signed receipt that replaced a withdrawn one, if there is one. Only signed work is ever pointed to from a verify page. */
export type Replacement = { id: string; title: string; by: string; at: string; digest: string };

export type Verified = NonNullable<ReturnType<typeof findForVerify>> & { result: VerifyResult; replacement?: Replacement; today: string };

/**
 * Finds a receipt and rechecks it. Returns null if there's no such receipt, and "cant_check" if anything goes
 * wrong while looking, so a failure to check can only ever read as a failure.
 */
export function verify(id: string, pin?: string, chain: ChainPin = {}): Verified | "cant_check" | null {
  // A verify visit is a good moment to look at the desk's source files again (once a minute at most).
  if (!publicDemo()) watchSourceFiles(deskDb());
  try {
    const found = findForVerify(id);
    if (!found) return null;
    const result = judge(found.receipt, found.receipt.status === "stamped" ? getSalts(found.db, id) : {}, pin, chain);
    const today = todayIn(nowOn(found.db), found.company.time_zone);
    if (result.state !== "withdrawn") return { ...found, result, today };
    const next = replacementsOf(found.db, id).find((r) => r.status === "stamped" && r.stamp && r.approved_by && !("missing" in r.approved_by));
    const signer = next?.approved_by as { name: string; at: string } | undefined;
    return { ...found, result, today, ...(next && signer ? { replacement: { id: next.id, title: next.work.title, by: signer.name, at: signer.at, digest: next.stamp!.digest } } : {}) };
  } catch (error) {
    console.error(error);
    return "cant_check";
  }
}

const HOW = [
  "Anyone can recheck this file, with no account and without trusting Inkfast.",
  "A field's hash is the SHA-256 of these lines joined by newlines: receipts/leaf/v1, the field's name, its salt, its value as canonical JSON (keys sorted, no spaces).",
  "The fingerprint is the SHA-256 of receipts/root/v1, a newline, then every field's hash as canonical JSON.",
  "A hidden field shows only its hash. Its value and salt stay with the company, so nobody can guess it. That also means only the company's server can recheck it, and \"rechecked\" below says what the server found.",
  "Something added after signing chains on: the SHA-256 of receipts/addendum/v1, the previous hash, its salt, then its field, value, by and at as canonical JSON.",
  "A link copied once something has been added also carries n, how many records were on that chain then, and head, the hash of the last of them. If the chain is now shorter, or its record at n isn't head, something added after signing was taken away, and the answer is No.",
  "A withdrawal is the last record on that chain, and is never hidden. The withdrawn block repeats it, and the two have to agree. A withdrawn receipt still rechecks, because what was signed hasn't changed, and it still means no.",
  "The Inkfast code has a working copy of this check at scripts/proof-checker.mjs.",
];

/** Everything needed to recheck a signed receipt: shown values with their salts, and only hashes for the rest. */
export function proofOf(receipt: Receipt, salts: Record<string, string>) {
  const hidden = hiddenPaths(receipt);
  const shown: Record<string, { salt: string | null; value: unknown }> = {};
  for (const [path, value] of Object.entries(leavesOf(receipt))) {
    if (!hidden.includes(path)) shown[path] = { salt: salts[path] ?? null, value };
  }
  const stamp = receipt.stamp!;
  return {
    id: receipt.id,
    signed: true,
    scheme: stamp.scheme,
    algorithm: stamp.algorithm,
    fingerprint: stamp.digest,
    field_hashes: stamp.fields,
    shown,
    hidden,
    ...(receipt.withdrawn ? { withdrawn: receipt.withdrawn } : {}),
    addenda: (receipt.addenda ?? []).map((addendum, index) => {
      if (isPrivate(addendum.value)) return { hash: addendum.hash, hidden: true };
      return { ...addendum, salt: salts[`addenda/${index}`] ?? null };
    }),
    rechecked: recheck(receipt, salts),
    how_to_check: HOW,
  };
}

