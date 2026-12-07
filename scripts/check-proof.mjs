// Rechecks a signed receipt from its proof, from the command line.
//
//   node scripts/check-proof.mjs http://localhost:3000/verify/<id>/proof.json
//   node scripts/check-proof.mjs <proof.json address or file> "<the whole verify link you were sent>"
//   node scripts/check-proof.mjs proof.json <the fingerprint from your link> [n] [head]
import { readFileSync } from "node:fs";
import { checkProof } from "./proof-checker.mjs";

const [where, from, nArg, headArg] = process.argv.slice(2);
if (!where) {
  console.log("Usage: node scripts/check-proof.mjs <proof.json address or file> [the verify link you were sent, or its fingerprint]");
  process.exit(2);
}
// A whole link carries the fingerprint and, once something was added after signing, the chain's n and head.
let fingerprint = from;
let chain = { n: nArg, head: headArg };
if (from && /[?&]fp=/.test(from)) {
  const query = new URLSearchParams(from.slice(from.indexOf("?") + 1));
  fingerprint = query.get("fp") ?? undefined;
  chain = { n: query.get("n") ?? undefined, head: query.get("head") ?? undefined };
}
const proof = /^https?:/.test(where) ? await (await fetch(where)).json() : JSON.parse(readFileSync(where, "utf8"));
if (!proof.signed) {
  console.log(proof.message ?? "Nobody has signed this.");
  process.exit(1);
}
const problems = checkProof(proof, fingerprint, chain);
if (problems.length) {
  console.log(`No. This doesn't check out:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
if (proof.rechecked && !proof.rechecked.ok) {
  console.log(`No. What's shown checks out, but the server's own recheck says this changed: ${proof.rechecked.changed.join(", ")}.`);
  process.exit(1);
}
if (proof.withdrawn) {
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(proof.withdrawn.at));
  console.log(`No. This work was withdrawn by ${proof.withdrawn.by} on ${day}.`);
  console.log(`Their reason: ${proof.withdrawn.reason}`);
  console.log(`What was signed hasn't changed. Every field shown still matches fingerprint ${proof.fingerprint}.`);
  process.exit(1);
}
const hiddenCount = proof.hidden.length;
console.log(`Yes. Every field shown matches fingerprint ${proof.fingerprint}.${hiddenCount ? ` ${hiddenCount} hidden ${hiddenCount === 1 ? "field is" : "fields are"} covered by hash only.` : ""}`);
if (!fingerprint) console.log("Pass the verify link you were sent too, to catch a receipt rewritten and signed again, or a record taken off its chain.");
