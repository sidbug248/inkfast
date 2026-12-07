// A working, independent check of an Inkfast proof. It imports nothing from Inkfast, on purpose: this is
// the whole of what anyone needs in order to recheck a signed receipt without trusting the server.
import { createHash } from "node:crypto";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Keys sorted, no spaces, undefined left out. */
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

/**
 * Returns what doesn't match, in words. An empty list means every field that can be seen checks out.
 * chainFromLink is what a copied link says about the chain of things added after signing: n, how many records it
 * had then, and head, the hash of the last of them. Records added since are fine; fewer means one was taken away.
 * Links made before anything was added carry neither, and check as they always did.
 */
export function checkProof(proof, fingerprintFromLink, chainFromLink = {}) {
  const problems = [];
  const hashes = proof.field_hashes ?? {};
  const hidden = new Set(proof.hidden ?? []);

  for (const path of Object.keys(hashes)) {
    if (!hidden.has(path) && !proof.shown?.[path]) problems.push(`${path} is signed, but neither shown nor hidden.`);
  }
  for (const [path, { salt, value }] of Object.entries(proof.shown ?? {})) {
    const hash = sha256(`receipts/leaf/v1\n${path}\n${salt}\n${canonical(value)}`);
    if (hashes[path] !== hash) problems.push(`${path} doesn't match its hash.`);
  }
  for (const path of hidden) {
    if (!hashes[path]) problems.push(`${path} is hidden, but has no hash.`);
    if (proof.shown?.[path]) problems.push(`${path} is marked hidden, but its value is here.`);
  }
  if (sha256(`receipts/root/v1\n${canonical(hashes)}`) !== proof.fingerprint) problems.push("The fingerprint doesn't match the field hashes.");
  if (fingerprintFromLink && fingerprintFromLink.toLowerCase() !== proof.fingerprint) problems.push("This isn't the fingerprint in your link.");

  let previous = proof.fingerprint;
  (proof.addenda ?? []).forEach((addendum, index) => {
    if (!addendum.hidden) {
      const { field, value, by, at } = addendum;
      if (addendum.hash !== sha256(`receipts/addendum/v1\n${previous}\n${addendum.salt}\n${canonical({ field, value, by, at })}`)) problems.push(`Addition ${index + 1} doesn't chain onto the seal.`);
    }
    previous = addendum.hash;
  });

  // A record taken off the end of the chain, such as a withdrawal, leaves the rest checking. Only the link can tell.
  const n = chainFromLink.n ?? undefined;
  const head = chainFromLink.head ?? undefined;
  if (n !== undefined || head !== undefined) {
    const chain = proof.addenda ?? [];
    if (n === undefined || head === undefined || !/^[1-9]\d{0,5}$/.test(String(n)) || !/^[a-f0-9]{64}$/i.test(String(head))) problems.push("The chain part of your link can't be read.");
    else if (chain.length < Number(n)) problems.push(`Your link says ${n} ${Number(n) === 1 ? "thing was" : "things were"} added after signing, and only ${chain.length} ${chain.length === 1 ? "is" : "are"} here now. Something added after it was signed is missing.`);
    else if (chain[Number(n) - 1].hash !== String(head).toLowerCase()) problems.push("The thing added after signing that your link names isn't the one here now.");
  }

  // A withdrawal has to be on the chain, and what's reported has to be what's on the chain.
  const records = (proof.addenda ?? []).filter((addendum) => addendum.field === "withdrawal");
  const said = proof.withdrawn;
  if (said && !records.length) problems.push("It says it was withdrawn, but there's no record of that on the chain.");
  if (!said && records.length) problems.push("There's a withdrawal on the chain, but the proof doesn't report it.");
  if (records.length > 1) problems.push("There's more than one withdrawal on the chain.");
  if (records.length && proof.addenda.at(-1) !== records[0]) problems.push("Something follows the withdrawal on the chain.");
  if (said && records.length) {
    const [record] = records;
    if (said.by !== record.by || said.at !== record.at || said.reason !== record.value?.reason) problems.push("The withdrawal it reports doesn't match the record on the chain.");
  }
  return problems;
}
