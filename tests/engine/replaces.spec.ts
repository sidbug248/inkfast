import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { createReceipt, editReceipt, recheckReceipt, Refused, replacementsOf, stampReceipt, withdrawReceipt } from "../../src/engine/desk";
import { getReceipt, getSalts, savePerson } from "../../src/engine/records";
import { verify } from "../../src/engine/verify";

// "Replaced by": the new receipt says what it replaces. The withdrawn receipt is never changed.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `replaces-${process.pid}-${folder}`);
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

function refusal(work: () => unknown): Refused {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(Refused);
    return error as Refused;
  }
  throw new Error("Expected a refusal, and it went through.");
}

const draft = (over: Record<string, unknown> = {}) => ({ title: "Q4 forecast", kind: "internal_briefing", made_by: { name: "Ana Ruiz" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 12.5, private: false }, ...over });
const sign = (db: ReturnType<typeof deskDb>, id: string) => stampReceipt(db, id, { approver: "Ana Ruiz", next: { finished: true } });

test("a signed receipt that was withdrawn is replaced without changing a byte of it", () => {
  const db = desk();
  const old = sign(db, createReceipt(db, draft()).id);
  withdrawReceipt(db, old.id, { reason: "Wrong numbers", by: "Sam Cole" });
  const before = { doc: JSON.stringify(getReceipt(db, old.id)!.doc), salts: JSON.stringify(getSalts(db, old.id)), addenda: (db.prepare("SELECT count(*) AS n FROM addenda WHERE receipt_id = ?").get(old.id) as { n: number }).n };

  const next = createReceipt(db, draft({ title: "Q4 forecast, corrected", replaces: old.id }));
  expect(getReceipt(db, next.id)!.doc.work.replaces).toBe(old.id);
  // Not signed yet, so the old verify link doesn't point anywhere yet.
  expect(replacementsOf(db, old.id).map((r) => r.id)).toEqual([next.id]);
  const unsigned = verify(old.id);
  expect(unsigned && unsigned !== "cant_check" && unsigned.replacement).toBeUndefined();

  const signed = sign(db, next.id);
  const found = verify(old.id);
  expect(found && found !== "cant_check" && found.result).toEqual({ state: "withdrawn", afterSigning: true });
  expect(found && found !== "cant_check" && found.replacement).toEqual({ id: next.id, title: "Q4 forecast, corrected", by: "Ana Ruiz", at: (signed.approved_by as { at: string }).at, digest: signed.stamp!.digest });

  // The old receipt, its salts and its chain are exactly as they were, and it still rechecks.
  expect(JSON.stringify(getReceipt(db, old.id)!.doc)).toBe(before.doc);
  expect(JSON.stringify(getSalts(db, old.id))).toBe(before.salts);
  expect((db.prepare("SELECT count(*) AS n FROM addenda WHERE receipt_id = ?").get(old.id) as { n: number }).n).toBe(before.addenda);
  expect(recheckReceipt(db, old.id)).toEqual({ ok: true, changed: [] });
  // What it replaces is inside the new receipt's seal.
  expect(recheckReceipt(db, next.id)).toEqual({ ok: true, changed: [] });
  db.exec("DROP TRIGGER stamped_never_changes");
  db.prepare("UPDATE receipts SET doc = json_remove(doc, '$.work.replaces') WHERE id = ?").run(next.id);
  expect(recheckReceipt(db, next.id)).toEqual({ ok: false, changed: ["work"] });
});

test("work withdrawn before signing can be replaced too", () => {
  const db = desk();
  const old = createReceipt(db, draft());
  withdrawReceipt(db, old.id, { reason: "Wrong kind", by: "Sam Cole" });
  const next = sign(db, createReceipt(db, draft({ replaces: old.id })).id);
  const found = verify(old.id);
  expect(found && found !== "cant_check" && found.replacement?.id).toBe(next.id);
});

test("only withdrawn work on this desk can be replaced", () => {
  const db = desk();
  const open = createReceipt(db, draft());
  const signed = sign(db, createReceipt(db, draft()).id);
  expect(refusal(() => createReceipt(db, draft({ replaces: open.id }))).message).toBe("Only withdrawn work can be replaced. Withdraw the old receipt first.");
  expect(refusal(() => createReceipt(db, draft({ replaces: signed.id }))).message).toBe("Only withdrawn work can be replaced. Withdraw the old receipt first.");
  expect(refusal(() => createReceipt(db, draft({ replaces: "r-nothinghere" }))).message).toBe("The receipt this is meant to replace isn't on this desk.");
});

test("what a receipt replaces is fixed when it's made", () => {
  const db = desk();
  const old = createReceipt(db, draft());
  const other = createReceipt(db, draft({ title: "Other" }));
  withdrawReceipt(db, old.id, { reason: "Wrong", by: "Sam Cole" });
  withdrawReceipt(db, other.id, { reason: "Wrong", by: "Sam Cole" });
  const next = createReceipt(db, draft({ replaces: old.id }));
  const plain = createReceipt(db, draft({ title: "Plain" }));
  // A change can't point it elsewhere, drop it, or add it to a receipt made without it.
  editReceipt(db, next.id, draft({ title: "Edited", replaces: other.id }), 1);
  expect(getReceipt(db, next.id)!.doc.work.replaces).toBe(old.id);
  editReceipt(db, next.id, draft({ title: "Edited again" }), 2);
  expect(getReceipt(db, next.id)!.doc.work.replaces).toBe(old.id);
  editReceipt(db, plain.id, draft({ title: "Plain", replaces: old.id }), 1);
  expect(getReceipt(db, plain.id)!.doc.work.replaces).toBeUndefined();
});

test("a replacement that was itself withdrawn doesn't count, and the newest signed one is the one shown", () => {
  const db = desk();
  const old = createReceipt(db, draft());
  withdrawReceipt(db, old.id, { reason: "Wrong", by: "Sam Cole" });
  const first = sign(db, createReceipt(db, draft({ title: "First try", replaces: old.id })).id);
  withdrawReceipt(db, first.id, { reason: "Also wrong", by: "Sam Cole" });
  expect(replacementsOf(db, old.id)).toEqual([]);
  const second = sign(db, createReceipt(db, draft({ title: "Second try", replaces: old.id })).id);
  const found = verify(old.id);
  expect(found && found !== "cant_check" && found.replacement?.id).toBe(second.id);
});
