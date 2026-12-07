// How a receipt is sealed, and how a seal is rechecked. Runs only on the server and in the scripts.
//
// Every field gets its own hash, made with its own random salt. The fingerprint is a hash of all those
// hashes. So a verify page can hide a field, publish only its hash, and the whole receipt still checks.
// The salt is what stops guessing: nobody can test "was the cost $14.20?" without it, and the salts of
// hidden fields never leave the server.
//
// The format is spelled out in spec/receipt-v0.4.json (v0.1, v0.2 and v0.3 receipts stay valid), so anyone can write their own checker.
import { createHash } from "node:crypto";
import { canonicalize } from "./canonical.mjs";

export const SCHEME = "salted-fields-v1";

const sha256 = (/** @type {string} */ text) => createHash("sha256").update(text).digest("hex");
const isGap = (/** @type {any} */ value) => typeof value === "object" && value !== null && value.missing === true;

/**
 * Private evidence on a check, as a verify link may show it: that it's there, who attached it and when. Never its
 * name, link or fingerprint. Evidence attached before the private switch has no `private` field and stays as signed.
 * @param {any} checks
 */
export function veiledChecks(checks) {
  if (!Array.isArray(checks)) return checks;
  return checks.map((check) =>
    (check.evidence ?? []).some((/** @type {any} */ piece) => piece.private === true)
      ? { ...check, evidence: check.evidence.map((/** @type {any} */ piece) => (piece.private === true ? { private: true, by: piece.by, at: piece.at } : piece)) }
      : check,
  );
}

/** Where each private piece of evidence lives in the seal: checks/0.evidence/1 and so on. @param {any} checks @returns {[string, unknown][]} */
function privateEvidence(checks) {
  if (!Array.isArray(checks)) return [];
  return checks.flatMap((check, i) => (check.evidence ?? []).flatMap((/** @type {any} */ piece, /** @type {number} */ j) => (piece.private === true ? [[`checks/${i}.evidence/${j}`, piece]] : [])));
}

/**
 * Every field the seal covers, by name. Sources get one each, so one can be hidden and the rest shown.
 * @param {any} receipt
 * @returns {Record<string, unknown>}
 */
export function leavesOf(receipt) {
  // The work itself and what an AI agent was asked each get a leaf of their own, so either can stay hidden.
  const { output, asked, account, ...work } = receipt.work;
  /** @type {Record<string, unknown>} */
  const leaves = {
    header: {
      spec_version: receipt.spec_version,
      id: receipt.id,
      created_at: receipt.created_at,
      provenance: receipt.provenance,
      status: receipt.status,
    },
    work,
    made_with: receipt.made_with,
    risk_tier: receipt.risk_tier,
    // Private evidence is a part of its own, so the checks can show while it stays hidden. In its place the checks
    // keep only that it's there, who attached it and when.
    checks: veiledChecks(receipt.checks),
    approved_by: receipt.approved_by,
    cost: receipt.cost,
    outcome: receipt.outcome,
    next: receipt.next,
    seal: { scheme: SCHEME, algorithm: "sha-256", mark: receipt.stamp?.mark, stamped_at: receipt.stamp?.stamped_at },
    // What is hidden is itself part of the seal, so "two private sources, both checked" can be trusted.
    hidden: {
      sources: Array.isArray(receipt.sources) ? receipt.sources.map((/** @type {any} */ s) => ({ private: s.private, checked: s.checked })) : null,
      cost: !isGap(receipt.cost) && !!receipt.cost?.private,
      outcome: !isGap(receipt.outcome) && !!receipt.outcome?.private,
      output: !!output?.private,
    },
  };
  if (output) leaves["work.output"] = output;
  if (asked !== undefined) leaves["work.asked"] = asked;
  if (account !== undefined) leaves["work.account"] = account;
  for (const [path, piece] of privateEvidence(receipt.checks)) leaves[path] = piece;
  // A source that's a file on this computer keeps its path and fingerprint in a part of its own, never shown on a verify link.
  if (Array.isArray(receipt.sources))
    receipt.sources.forEach((/** @type {any} */ source, /** @type {number} */ i) => {
      if (source.local === undefined) leaves[`sources/${i}`] = source;
      else {
        const { local, ...rest } = source;
        leaves[`sources/${i}`] = rest;
        leaves[`sources/${i}.local`] = local;
      }
    });
  else leaves.sources = receipt.sources;
  return leaves;
}

/** Which fields a verify link leaves out. Only their hashes are public. @param {any} receipt @returns {string[]} */
export function hiddenPaths(receipt) {
  const out = [];
  if (Array.isArray(receipt.sources))
    receipt.sources.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
      if (s.private) out.push(`sources/${i}`);
      if (s.local !== undefined) out.push(`sources/${i}.local`);
    });
  if (!isGap(receipt.cost) && receipt.cost?.private) out.push("cost");
  if (!isGap(receipt.outcome) && receipt.outcome?.private) out.push("outcome");
  if (receipt.work.output?.private) out.push("work.output");
  // What an agent was asked can hold anything, so it never shows on a verify link. The seal still covers it.
  if (receipt.work.asked !== undefined) out.push("work.asked");
  if (receipt.work.account !== undefined) out.push("work.account");
  for (const [path] of privateEvidence(receipt.checks)) out.push(path);
  return out;
}

// The tags receipts/leaf/v1, receipts/root/v1 and receipts/addendum/v1 are frozen protocol names, not branding.
// Every seal ever made depends on them, so they never change with the product's name (tests/engine/frozen-protocol.spec.ts).

/** @param {string} path @param {string} salt @param {unknown} value */
export const leafHash = (path, salt, value) => sha256(`receipts/leaf/v1\n${path}\n${salt}\n${canonicalize(value)}`);

/** The fingerprint: one hash over every field's hash. @param {Record<string, string>} fields */
export const rootOf = (fields) => sha256(`receipts/root/v1\n${canonicalize(fields)}`);

/**
 * Seals a receipt that already has its approver, next step and stamp's mark and time.
 * @param {any} receipt
 * @param {(path: string) => string} saltFor
 * @returns {{ stamp: any, salts: Record<string, string> }}
 */
export function seal(receipt, saltFor) {
  /** @type {Record<string, string>} */
  const fields = {};
  /** @type {Record<string, string>} */
  const salts = {};
  for (const [path, value] of Object.entries(leavesOf(receipt))) {
    salts[path] = saltFor(path);
    fields[path] = leafHash(path, salts[path], value);
  }
  return {
    stamp: {
      scheme: SCHEME,
      mark: receipt.stamp.mark,
      algorithm: "sha-256",
      digest: rootOf(fields),
      fields,
      stamped_at: receipt.stamp.stamped_at,
    },
    salts,
  };
}

/**
 * The real recheck: recomputes every hash from what is stored right now.
 * @param {any} receipt
 * @param {Record<string, string>} salts
 * @returns {{ ok: boolean, changed: string[] }} Which fields no longer match, by name. Never their values.
 */
export function recheck(receipt, salts) {
  const stamp = receipt.stamp;
  if (!stamp?.fields || !stamp.digest) return { ok: false, changed: ["stamp"] };
  const leaves = leavesOf(receipt);
  const changed = new Set();
  for (const [path, value] of Object.entries(leaves)) {
    const salt = salts[path];
    if (!salt || stamp.fields[path] !== leafHash(path, salt, value)) changed.add(path);
  }
  // A field that was signed and has since gone is a change too.
  for (const path of Object.keys(stamp.fields)) if (!(path in leaves)) changed.add(path);
  if (rootOf(stamp.fields) !== stamp.digest) changed.add("stamp");
  // Anything added after signing has to chain back to this seal, unbroken.
  let previous = stamp.digest;
  (receipt.addenda ?? []).forEach((/** @type {any} */ addendum, /** @type {number} */ i) => {
    const path = `addenda/${i}`;
    const salt = salts[path];
    if (!salt || addendum.hash !== addendumHash(previous, salt, addendum)) changed.add(path);
    previous = addendum.hash;
  });
  return { ok: changed.size === 0, changed: [...changed].sort() };
}

/**
 * A link can pin the chain of things added after signing as it was when the link was made: n, how many records there
 * were, and head, the hash of the last of them. Records added later are fine. Returns null when the pin holds or there
 * isn't one; "shorter" or "different" when something added after signing was taken away; "malformed" for a pin that
 * can't be read, which is never a pass. The same rule is in scripts/proof-checker.mjs.
 * @param {{ hash: string }[]} addenda
 * @param {{ n?: string | null, head?: string | null }} pin
 * @returns {null | "shorter" | "different" | "malformed"}
 */
export function chainPinProblem(addenda, pin) {
  const n = pin.n ?? undefined;
  const head = pin.head ?? undefined;
  if (n === undefined && head === undefined) return null;
  if (n === undefined || head === undefined || !/^[1-9]\d{0,5}$/.test(n) || !/^[a-f0-9]{64}$/i.test(head)) return "malformed";
  const count = Number(n);
  if (addenda.length < count) return "shorter";
  return addenda[count - 1].hash === head.toLowerCase() ? null : "different";
}

/**
 * Outcome or cost added after signing. It can't change what was signed, so it chains onto it.
 * @param {string} previous The fingerprint, or the hash of the addendum before this one.
 * @param {string} salt
 * @param {{ field: string, value: unknown, by: string, at: string }} addendum
 */
export const addendumHash = (previous, salt, { field, value, by, at }) =>
  sha256(`receipts/addendum/v1\n${previous}\n${salt}\n${canonicalize({ field, value, by, at })}`);
