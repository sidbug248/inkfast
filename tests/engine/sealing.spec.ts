import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { demoSalt } from "../../src/lib/demo-salt.mjs";
import { addendumHash, hiddenPaths, leafHash, leavesOf, recheck, rootOf, seal } from "../../src/lib/sealing.mjs";

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const samples: Any[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
const signed = () => structuredClone(samples.find((r) => r.id === "r-1038")!);
const random = () => randomBytes(16).toString("hex");

function sealedWithSalts() {
  const receipt = signed();
  receipt.stamp = { mark: receipt.stamp.mark, stamped_at: receipt.stamp.stamped_at };
  const { stamp, salts } = seal(receipt, random);
  receipt.stamp = stamp;
  return { receipt, salts };
}

const demoSalts = (receipt: Any) => Object.fromEntries(Object.keys(leavesOf(receipt)).map((path) => [path, demoSalt(receipt.id, path)]));

test("every stamped sample receipt rechecks clean", () => {
  const stamped = samples.filter((r) => r.stamp);
  expect(stamped.length).toBe(8);
  for (const receipt of stamped) expect(recheck(receipt, demoSalts(receipt))).toEqual({ ok: true, changed: [] });
});

test("the seal covers all ten fields, every source on its own, and what is hidden", () => {
  const { receipt } = sealedWithSalts();
  const paths = Object.keys(receipt.stamp.fields);
  for (const field of ["header", "work", "made_with", "risk_tier", "checks", "approved_by", "cost", "outcome", "next", "seal", "hidden"]) {
    expect(paths).toContain(field);
  }
  expect(paths.filter((p) => p.startsWith("sources/"))).toHaveLength(receipt.sources.length);
});

const changes: [string, string, (r: Any) => void][] = [
  ["the title", "work", (r) => (r.work.title = "Something else")],
  ["the kind of work", "work", (r) => (r.work.kind = "social_copy")],
  ["a tool", "made_with", (r) => (r.made_with[0].tool = "Something else")],
  ["a public source", "sources/0", (r) => (r.sources[0].title = "Something else")],
  ["a hidden source", "sources/3", (r) => (r.sources[3].title = "Something else")],
  ["the tier", "risk_tier", (r) => (r.risk_tier.level = "low")],
  ["a check", "checks", (r) => (r.checks[0].result = "failed")],
  ["the approver", "approved_by", (r) => (r.approved_by.name = "Someone Else")],
  ["the signing time", "approved_by", (r) => (r.approved_by.at = "2026-01-01T09:00:00-05:00")],
  ["a hidden cost", "cost", (r) => (r.cost.total_usd = 1)],
  ["a hidden outcome", "outcome", (r) => (r.outcome.summary = "Something else")],
  ["the next step's owner", "next", (r) => (r.next.owner = "Someone Else")],
  ["the mark on the seal", "seal", (r) => (r.stamp.mark = "X. Nobody")],
  ["the status", "header", (r) => (r.status = "waiting")],
  ["the opened date", "header", (r) => (r.created_at = "2026-01-01T09:00:00-05:00")],
  ["whether a source is private", "hidden", (r) => (r.sources[3].private = false)],
  ["a private piece of evidence", "checks/0.evidence/0", (r) => (r.checks[0].evidence[0].name = "Something else")],
  ["who attached private evidence", "checks", (r) => (r.checks[0].evidence[0].by = "Someone Else")],
  ["whether evidence is private", "checks", (r) => (r.checks[0].evidence[0].private = false)],
];

for (const [name, path, change] of changes) {
  test(`changing ${name} fails the recheck, and names ${path}`, () => {
    const { receipt, salts } = sealedWithSalts();
    change(receipt);
    const result = recheck(receipt, salts);
    expect(result.ok).toBe(false);
    expect(result.changed).toContain(path);
  });
}

test("private evidence is a hidden part of its own: the checks keep only that it's there, who attached it and when", () => {
  const { receipt } = sealedWithSalts();
  const piece = receipt.checks[0].evidence[0];
  expect(piece.private).toBe(true);
  const leaves = leavesOf(receipt);
  expect(leaves["checks/0.evidence/0"]).toEqual(piece);
  expect((leaves.checks as Any[])[0].evidence[0]).toEqual({ private: true, by: piece.by, at: piece.at });
  expect(JSON.stringify(leaves.checks)).not.toContain(piece.name);
  expect(JSON.stringify(leaves.checks)).not.toContain(piece.url);
  expect(hiddenPaths(receipt)).toContain("checks/0.evidence/0");
  expect(Object.keys(receipt.stamp.fields)).toContain("checks/0.evidence/0");
});

test("evidence attached before the private switch seals as it always did, so old seals still hold", () => {
  const receipt = signed();
  for (const check of receipt.checks) for (const piece of check.evidence ?? []) delete piece.private;
  const leaves = leavesOf(receipt);
  expect(leaves.checks).toEqual(receipt.checks);
  expect(Object.keys(leaves).filter((path) => path.startsWith("checks/"))).toEqual([]);
  expect(hiddenPaths(receipt).filter((path) => path.startsWith("checks/"))).toEqual([]);
});

test("a source removed after signing is caught, and so is one added", () => {
  const removed = sealedWithSalts();
  removed.receipt.sources.pop();
  expect(recheck(removed.receipt, removed.salts).ok).toBe(false);
  const added = sealedWithSalts();
  added.receipt.sources.push({ title: "New", checked: true, private: false });
  expect(recheck(added.receipt, added.salts).ok).toBe(false);
});

test("a recheck never reports a value, only a field's name", () => {
  const { receipt, salts } = sealedWithSalts();
  receipt.cost.total_usd = 99999;
  expect(JSON.stringify(recheck(receipt, salts))).not.toContain("99999");
});

test("the hidden paths are the private ones", () => {
  expect(hiddenPaths(signed()).sort()).toEqual(["checks/0.evidence/0", "checks/1.evidence/0", "cost", "outcome", "sources/3", "sources/4"]);
});

test("a salt really blinds a field: the same value hashes differently, and can't be matched by guessing without it", () => {
  const value = { total_usd: 14.2, private: true };
  expect(leafHash("cost", random(), value)).not.toBe(leafHash("cost", random(), value));
  const { receipt } = sealedWithSalts();
  const guess = leafHash("cost", "", receipt.cost);
  expect(receipt.stamp.fields.cost).not.toBe(guess);
});

test("two seals of the same receipt share no hash when the salts are random", () => {
  const a = sealedWithSalts().receipt.stamp.fields;
  const b = sealedWithSalts().receipt.stamp.fields;
  for (const path of Object.keys(a)) expect(a[path]).not.toBe(b[path]);
});

test("the fingerprint depends on every field's hash", () => {
  const { receipt } = sealedWithSalts();
  const fields = { ...receipt.stamp.fields, next: "0".repeat(64) };
  expect(rootOf(fields)).not.toBe(receipt.stamp.digest);
});

test("rewriting a hash to match a change still fails, because the fingerprint no longer matches", () => {
  const { receipt, salts } = sealedWithSalts();
  receipt.cost.total_usd = 1;
  receipt.stamp.fields.cost = leafHash("cost", salts.cost, receipt.cost);
  const result = recheck(receipt, salts);
  expect(result.ok).toBe(false);
  expect(result.changed).toContain("stamp");
});

test("rewriting every hash and the fingerprint passes on its own, which is why links carry a pin", () => {
  const { receipt, salts } = sealedWithSalts();
  const pinned = receipt.stamp.digest;
  receipt.cost.total_usd = 1;
  receipt.stamp.fields.cost = leafHash("cost", salts.cost, receipt.cost);
  receipt.stamp.digest = rootOf(receipt.stamp.fields);
  expect(recheck(receipt, salts).ok).toBe(true);
  expect(receipt.stamp.digest).not.toBe(pinned);
});

test("an outcome added after signing chains onto the seal and leaves what was signed alone", () => {
  const { receipt, salts } = sealedWithSalts();
  const first = { field: "outcome", value: { type: "number", summary: "Saved 40 hours.", private: false }, by: "Grace Lindqvist", at: "2026-11-20T10:00:00-05:00" };
  salts["addenda/0"] = random();
  const hash = addendumHash(receipt.stamp.digest, salts["addenda/0"], first);
  receipt.addenda = [{ ...first, hash }];
  expect(recheck(receipt, salts).ok).toBe(true);

  const second = { field: "cost", value: { total_usd: 20, private: false }, by: "Grace Lindqvist", at: "2026-11-21T10:00:00-05:00" };
  salts["addenda/1"] = random();
  receipt.addenda.push({ ...second, hash: addendumHash(hash, salts["addenda/1"], second) });
  expect(recheck(receipt, salts).ok).toBe(true);

  receipt.addenda[0].value.summary = "Saved 400 hours.";
  expect(recheck(receipt, salts).changed).toContain("addenda/0");
});

test("an addendum can't be dropped from the middle of the chain", () => {
  const { receipt, salts } = sealedWithSalts();
  const entry = (i: number, previous: string) => {
    const body = { field: "outcome", value: { type: "number", summary: `Note ${i}`, private: false }, by: "A", at: "2026-11-20T10:00:00-05:00" };
    salts[`addenda/${i}`] = random();
    return { ...body, hash: addendumHash(previous, salts[`addenda/${i}`], body) };
  };
  const a = entry(0, receipt.stamp.digest);
  const b = entry(1, a.hash);
  const c = entry(2, b.hash);
  receipt.addenda = [a, c];
  expect(recheck(receipt, salts).ok).toBe(false);
});
