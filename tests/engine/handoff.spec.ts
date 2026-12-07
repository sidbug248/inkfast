import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { fileAgentDraft } from "../../src/engine/agents";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { createReceipt, editReceipt, readReceipt, recheckReceipt, Refused, stampReceipt, type Draft } from "../../src/engine/desk";
import { getReceipt, getSalts, savePerson } from "../../src/engine/records";
import { demoSalt } from "../../src/lib/demo-salt.mjs";
import { leavesOf, recheck } from "../../src/lib/sealing.mjs";
import type { Receipt } from "../../src/lib/types";

// Handoff fields: an agent can say which receipt its work continues and who it goes to next. Both are sealed with
// the work under the same salted-fields-v1 rules, with no new tag, so every receipt sealed before them still rechecks.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `handoff-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function desk() {
  const db = deskDb();
  savePerson(db, { name: "Ana Ruiz", role: "Finance Analyst", can_sign: false });
  savePerson(db, { name: "Sam Cole", role: "Finance Director", can_sign: true });
  return db;
}

const draft = (overrides: Record<string, unknown> = {}) =>
  ({
    title: "Q4 forecast",
    summary: "A forecast.",
    kind: "financial_forecast",
    team: "Finance",
    made_by: { name: "Ana Ruiz" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Ledger", url: "https://example.com/ledger", checked: true, checked_by: "Ana Ruiz", private: false }],
    checks: [{ name: "Totals tie out", result: "passed", by: "Ana Ruiz" }],
    cost: { total_usd: 12.5, private: false },
    ...overrides,
  }) as unknown as Draft;
const next = { action: "Share it", owner: "Ana Ruiz", by: "2026-12-01" };

test("receipts sealed before the handoff fields existed still recheck, field by field", () => {
  const samples: Receipt[] = JSON.parse(readFileSync("data/receipts.json", "utf8"));
  const signed = samples.filter((receipt) => receipt.stamp);
  expect(signed.length).toBeGreaterThan(0);
  for (const receipt of signed) expect(["0.1", "0.2"]).toContain(receipt.spec_version);
  for (const receipt of signed) {
    expect(receipt.work.parent_receipt).toBeUndefined();
    const salts = Object.fromEntries(Object.keys(leavesOf(receipt)).map((path) => [path, demoSalt(receipt.id, path)]));
    expect(recheck(receipt, salts), receipt.id).toEqual({ ok: true, changed: [] });
  }
});

test("a handoff is sealed with the work: it rechecks, and changing it afterwards shows", () => {
  const db = desk();
  const parent = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
  const child = createReceipt(db, draft({ title: "Q4 forecast, regional split" }), "claude-code", { parent_receipt: parent.id, handed_to: "Ops agent" });
  expect(child.spec_version).toBe("0.3");
  expect(child.work.parent_receipt).toBe(parent.id);
  expect(child.work.handed_to).toBe("Ops agent");
  // A new leaf would mean a new rule. These live inside the work leaf, the one every receipt already has.
  expect(Object.keys(leavesOf(child))).not.toContain("work.parent_receipt");
  expect(leavesOf(child).work).toMatchObject({ parent_receipt: parent.id, handed_to: "Ops agent" });

  stampReceipt(db, child.id, { approver: "Sam Cole", next });
  expect(recheckReceipt(db, child.id)).toEqual({ ok: true, changed: [] });
  const stored = getReceipt(db, child.id)!.doc as Receipt;
  const tampered = { ...stored, work: { ...stored.work, handed_to: "Someone else" } };
  expect(recheck(tampered, getSalts(db, child.id))).toEqual({ ok: false, changed: ["work"] });
  const dropped = { ...stored, work: { ...stored.work, parent_receipt: undefined } };
  expect(recheck(JSON.parse(JSON.stringify(dropped)), getSalts(db, child.id)).ok).toBe(false);
});

test("a person changing the draft keeps the handoff the agent reported", () => {
  const db = desk();
  const parent = createReceipt(db, draft());
  const child = createReceipt(db, draft({ title: "Follow-up" }), "claude-code", { parent_receipt: parent.id, handed_to: "Ops agent" });
  const edited = editReceipt(db, child.id, draft({ title: "Follow-up, renamed" }), getReceipt(db, child.id)!.version, "Ana Ruiz");
  expect(edited.work.title).toBe("Follow-up, renamed");
  expect(edited.work.parent_receipt).toBe(parent.id);
  expect(edited.work.handed_to).toBe("Ops agent");
});

test("an agent can hand work on, but only from a receipt this desk has, and it never moves a tier", () => {
  const db = desk();
  const parent = createReceipt(db, draft());
  expect(readReceipt(db, parent.id)?.risk_tier).toMatchObject({ level: "high" });
  const filed = fileAgentDraft(db, "claude-code", "mcp", { title: "Briefing from the forecast", asked: "Brief the team.", kind: "internal_briefing", parent_receipt: parent.id, handed_to: "Ana Ruiz" });
  const child = readReceipt(db, filed.id)!;
  expect(child.work.parent_receipt).toBe(parent.id);
  expect(child.work.handed_to).toBe("Ana Ruiz");
  // Continuing high-risk work doesn't make a briefing high risk, and nothing about the parent changes.
  expect(filed.risk).toBe("low");
  expect(readReceipt(db, parent.id)?.risk_tier).toMatchObject({ level: "high" });

  const refused = (raw: Record<string, unknown>) => {
    try {
      fileAgentDraft(db, "claude-code", "mcp", { title: "Note", asked: "Write it.", kind: "internal_briefing", ...raw });
    } catch (error) {
      expect(error).toBeInstanceOf(Refused);
      return (error as Refused).message;
    }
    throw new Error("Expected a refusal.");
  };
  expect(refused({ parent_receipt: "r-nothere" })).toBe("Nothing was filed. There's no receipt r-nothere on this desk to continue.");
  expect(refused({ parent_receipt: "R 1032!" })).toContain("parent_receipt must be a receipt id, like r-1032.");
  expect(refused({ handed_to: "   " })).toContain("handed_to can't be blank.");
  expect(refused({ handed_to: "x".repeat(121) })).toContain("handed_to");
});
