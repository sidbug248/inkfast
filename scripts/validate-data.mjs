// Proves the sample data follows the published format, and that the format
// refuses the things it promises to refuse. Run: npm run validate
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { demoSalt } from "../src/lib/demo-salt.mjs";
import { leavesOf, recheck } from "../src/lib/sealing.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const schema = read("spec/receipt-v0.1.json");
// Every v0.1 receipt must also be a valid v0.2 receipt, and every receipt a valid v0.3 and v0.4 one.
const schema2 = read("spec/receipt-v0.2.json");
const schema3 = read("spec/receipt-v0.3.json");
const schema4 = read("spec/receipt-v0.4.json");
const schema5 = read("spec/receipt-v0.5.json");
const live = read("data/receipts.json");
const rescue = read("data/rescue.json");
const plain = read("data/plain-language.json");
const policies = read("data/policies.json");

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats.default(ajv);
const validate = ajv.compile(schema);
const validate2 = ajv.compile(schema2);
const validate3 = ajv.compile(schema3);
const validate4 = ajv.compile(schema4);
const validate5 = ajv.compile(schema5);
const draftSchema = ajv.compile(read("spec/agent-draft-v0.2.json"));

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

const all = [...live, ...rescue.receipts];
for (const receipt of all) {
  if (!validate5(receipt)) {
    fail(`${receipt.id} is a v${receipt.spec_version} receipt that v0.5 doesn't accept`);
    console.error(validate5.errors);
  }
  // Only a receipt whose tools say their model's origin is written as 0.5; older formats needn't know it.
  if (receipt.spec_version === "0.5") continue;
  if (!validate4(receipt)) {
    fail(`${receipt.id} is a v${receipt.spec_version} receipt that v0.4 doesn't accept`);
    console.error(validate4.errors);
  }
  if (!validate3(receipt)) {
    fail(`${receipt.id} is a v${receipt.spec_version} receipt that v0.3 doesn't accept`);
    console.error(validate3.errors);
  }
  if (!validate2(receipt)) {
    fail(`${receipt.id} is a v${receipt.spec_version} receipt that v0.2 doesn't accept`);
    console.error(validate2.errors);
  }
  // A v0.2 sample uses what only v0.2 has, such as evidence on a check or an exception's last day.
  if (receipt.spec_version === "0.1" && !validate(receipt)) {
    fail(`${receipt.id} does not match the schema`);
    console.error(validate.errors);
  }
}
console.log(`Schema: ${all.length} receipts checked (${live.length} live, ${rescue.receipts.length} rebuilt).`);

for (const receipt of live.filter((r) => r.stamp)) {
  const salts = Object.fromEntries(Object.keys(leavesOf(receipt)).map((path) => [path, demoSalt(receipt.id, path)]));
  const { ok, changed } = recheck(receipt, salts);
  if (!ok) fail(`${receipt.id} seal does not match its contents: ${changed.join(", ")}`);
}
console.log(`Seals: ${live.filter((r) => r.stamp).length} rechecked field by field.`);

// Larkmoor's made-up history may only name receipts and people the sample has, and only kinds of event History knows.
const history = read("data/history.json");
const company = read("data/company.json");
const KNOWN = new Set(["made", "edited", "kind_changed", "name_fixed", "stamped", "withdrawn", "withdrawn_after_signing", "added_after_signing", "rebuilt", "rescue_brought_in", "rescue_brought_in_again", "rescue_started", "rescue_owner_changed", "rescue_set_aside", "company_saved", "person_saved", "person_changed", "person_left", "person_back", "policy_changed", "sharing_on", "sharing_off", "desk_restored", "agent_connected", "agent_on", "agent_off", "source_changed", "link_checked", "pdf_stamped", "evidence_attached", "evidence_shown", "evidence_hidden",
]);
const names = new Set(company.people.map((person) => person.name));
const ids = new Set(all.map((receipt) => receipt.id));
for (const event of history.events) {
  if (!KNOWN.has(event.type)) fail(`history: ${event.type} isn't a kind of event History knows`);
  if (event.receipt_id && !ids.has(event.receipt_id)) fail(`history: ${event.receipt_id} isn't a sample receipt`);
  if (event.actor && !names.has(event.actor)) fail(`history: ${event.actor} isn't on the sample desk`);
  if (Number.isNaN(Date.parse(event.at)) || Date.parse(event.at) > Date.parse(company.now)) fail(`history: ${event.at} isn't a time before the sample's now`);
}
console.log(`History: ${history.events.length} made-up events checked.`);

// The agent draft format: the guide's example is valid, and the format refuses what it promises to refuse.
const example = { title: "Supplier email summary", asked: "Summarize this week's supplier emails for the buyer.", model: "qwen3:8b", sources: [{ title: "Supplier inbox, Nov 16 to 20" }], checks: [{ name: "Every supplier named in the inbox appears", result: "passed" }], cost: { tokens: 4200 }, suggested_risk: "low" };
if (!draftSchema(example)) fail("the agent draft example doesn't match spec/agent-draft-v0.2.json");
if (!draftSchema({ ...example, parent_receipt: "r-1031", handed_to: "Ops agent" })) fail("the agent draft format refuses a handoff it promises to take");
if (draftSchema({ ...example, parent_receipt: "R 1031!" })) fail("the agent draft format accepts a parent that isn't a receipt id");
if (draftSchema({ ...example, handed_to: "" })) fail("the agent draft format accepts a blank handoff");
for (const [why, bad] of [["a tier", { ...example, risk_tier: "low" }], ["a signature", { ...example, approved_by: "Grace" }], ["a stamp", { ...example, stamp: {} }], ["a checked source", { ...example, sources: [{ title: "x", checked: true }] }], ["no title", { asked: "x" }]]) {
  if (draftSchema(bad)) fail(`the agent draft format accepts ${why}`);
}
console.log("Agent drafts: the format takes the example and refuses a tier, a signature, a stamp and a checked source.");

// The format must refuse these.
// They start from the captions receipt as v0.1 knew it, without its approved exception, which only v0.2 has.
const base = () => {
  const receipt = structuredClone(live.find((r) => r.id === "r-1031"));
  delete receipt.approved_by.exceptions;
  receipt.spec_version = "0.1";
  return receipt;
};
const refusals = [
  ["an agent setting its own tier", (r) => { r.risk_tier.set_by = "agent"; }],
  ["a stamped receipt with no approver", (r) => { r.approved_by = null; }],
  ["a stamped receipt with no next step", (r) => { r.next = null; }],
  ["a cost with no parts", (r) => { r.cost = { private: false }; }],
  ["an outcome with neither a type nor a sentence", (r) => { r.outcome = { private: false }; }],
  ["a next step with no owner", (r) => { r.next = { action: "x" }; }],
  ["a finished mark that isn't true", (r) => { r.next = { finished: false }; }],
  ["a finished mark that also names a step", (r) => { r.next = { finished: true, action: "x" }; }],
  ["a stamped receipt with no stamp", (r) => { r.stamp = null; }],
  ["a stamped receipt whose approver is a gap", (r) => { r.approved_by = { missing: true, reason: "x" }; }],
  ["an unsigned receipt that carries an approver", (r) => { r.status = "waiting"; r.stamp = null; }],
  ["an unsigned receipt that carries a stamp", (r) => { r.status = "waiting"; r.approved_by = null; }],
  ["recorded high-risk work with no signature", (r) => { r.status = "recorded"; r.stamp = null; r.approved_by = null; r.risk_tier.level = "high"; }],
  ["an unknown tier", (r) => { r.risk_tier.level = "none"; }],
  ["an extra field", (r) => { r.surprise = true; }],
  ["a stamp with no field hashes", (r) => { delete r.stamp.fields; }],
  ["a stamp from an unknown scheme", (r) => { r.stamp.scheme = "trust-me"; }],
  ["a withdrawn receipt with no reason", (r) => { r.status = "withdrawn"; r.stamp = null; r.approved_by = null; }],
  ["a stamped receipt that says it was withdrawn", (r) => { r.withdrawn = { reason: "x", by: "x", at: "2026-11-06T15:42:00-05:00" }; }],
  ["an unsigned receipt with something added after signing", (r) => { r.status = "waiting"; r.stamp = null; r.approved_by = null; r.addenda = []; }],
];
for (const [name, change] of refusals) {
  const candidate = base();
  change(candidate);
  if (validate(candidate)) fail(`schema accepted ${name}`);
}
console.log(`Refusals: ${refusals.length} bad receipts tried.`);

// The format must accept these.
const acceptances = [
  ["a stamped receipt marked finished", (r) => { r.next = { finished: true }; }],
  ["a cost that's only hours", (r) => { r.cost = { hours: 1, private: false }; }],
  ["a rough cost", (r) => { r.cost = { total_usd: 40, rough: true, private: false }; }],
  ["an outcome that's only a type", (r) => { r.outcome = { type: "decision", private: false }; }],
  ["an outcome that's only a sentence", (r) => { r.outcome = { summary: "x", private: false }; }],
  ["a signed receipt with a withdrawal on its chain", (r) => { r.withdrawn = { reason: "x", by: "x", at: "2026-11-06T15:42:00-05:00" }; r.addenda = [{ field: "withdrawal", value: { reason: "x", private: false }, by: "x", at: "2026-11-06T15:42:00-05:00", hash: "a".repeat(64) }]; }],
  ["a signed receipt with an update", (r) => { r.addenda = [{ field: "update", value: { text: "It reached 18,000 people.", private: false }, by: "x", at: "2026-11-06T15:42:00-05:00", hash: "a".repeat(64) }]; }],
  ["a next step with no date", (r) => { r.next = { action: "x", owner: "y" }; }],
];
for (const [name, change] of acceptances) {
  const candidate = base();
  change(candidate);
  if (!validate(candidate)) fail(`schema refused ${name}`);
}
console.log(`Acceptances: ${acceptances.length} good receipts tried.`);

// v0.4: a next step marked done, or undone, can follow any signed receipt. It's never private, and it says only done.
const mark = (value) => (r) => { r.addenda = [{ field: "next_step", value, by: "x", at: "2026-11-06T15:42:00-05:00", hash: "a".repeat(64) }]; };
const marks = [
  ["a next step marked done", mark({ done: true, private: false }), true],
  ["a next step marked not done after all", mark({ done: false, private: false }), true],
  ["a private next-step mark", mark({ done: true, private: true }), false],
  ["a next-step mark that isn't yes or no", mark({ done: "yes", private: false }), false],
  ["a next-step mark that says more than done", mark({ done: true, note: "x", private: false }), false],
];
for (const [name, change, ok] of marks) {
  const candidate = base();
  change(candidate);
  if (validate4(candidate) !== ok) fail(`v0.4 ${ok ? "refused" : "accepted"} ${name}`);
  if (validate3(candidate)) fail(`v0.3 accepted ${name}, which only v0.4 knows`);
}
console.log(`Next-step marks: ${marks.length} tried against v0.4.`);

// Sample data consistency against the policy that set each tier.
const standard = policies.presets.find((p) => p.id === "standard");
for (const receipt of live) {
  const expected = standard.kinds[receipt.work.kind];
  if (receipt.risk_tier.level !== expected) fail(`${receipt.id} tier ${receipt.risk_tier.level} is not what policy says (${expected})`);
}
for (const preset of policies.presets) {
  for (const kind of policies.kinds) {
    if (!preset.kinds[kind.id]) fail(`${preset.id} has no tier for ${kind.id}`);
  }
}

// Plain-language versions: present for every receipt, and readable.
const syllables = (word) => {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return Math.max(1, (trimmed.match(/[aeiouy]{1,2}/g) ?? []).length);
};
const grade = (text) => {
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) ?? []).length);
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, w) => sum + syllables(w), 0);
  return 0.39 * (words.length / sentences) + 11.8 * (total / words.length) - 15.59;
};
const collect = (entry) => [entry.summary, entry.tier, ...(entry.checks ?? []), entry.outcome, entry.next].filter(Boolean).join(" ");
let gradeSum = 0;
let gradeMax = 0;
for (const receipt of all) {
  const entry = plain.receipts[receipt.id];
  if (!entry) {
    fail(`${receipt.id} has no plain-language version`);
    continue;
  }
  const g = grade(collect(entry));
  gradeSum += g;
  gradeMax = Math.max(gradeMax, g);
  if (g > 9.5) fail(`${receipt.id} plain version reads at about grade ${g.toFixed(1)}`);
  if (Array.isArray(receipt.checks) && Array.isArray(entry.checks) && entry.checks.length !== receipt.checks.length) {
    fail(`${receipt.id} plain checks count does not match`);
  }
}
console.log(`Plain language: average grade ${(gradeSum / all.length).toFixed(1)}, highest ${gradeMax.toFixed(1)} (Flesch-Kincaid estimate).`);

// No em dashes in anything a reader can see.
const readable = ["data/company.json", "data/receipts.json", "data/rescue.json", "data/plain-language.json", "data/policies.json"];
for (const path of readable) {
  if (readFileSync(path, "utf8").includes("—")) fail(`${path} contains an em dash`);
}


if (failures) {
  console.error(`\n${failures} problem(s) found.`);
  process.exit(1);
}
console.log("\nAll sample data is valid.");
