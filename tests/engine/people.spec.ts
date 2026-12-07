import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { changePerson, createReceipt, readReceipt, recheckReceipt, Refused, savePersonOnDesk, setPersonHere, stampReceipt, withdrawReceipt } from "../../src/engine/desk";
import { eventsFor, getReceipt, listEveryone, listPeople, savePerson } from "../../src/engine/records";

// Fixing a name, and marking someone as no longer here. Nothing signed changes, and nobody is deleted.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `people-${process.pid}-${folder}`);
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
  savePerson(db, { name: "Lee Park", role: "Marketing", can_sign: true });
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
const events = (db: ReturnType<typeof deskDb>, type: string) => (db.prepare("SELECT detail FROM events WHERE type = ? ORDER BY seq").all(type) as { detail: string }[]).map((row) => JSON.parse(row.detail));

test("a name can be fixed while nothing on record holds it, and the change is logged", () => {
  const db = desk();
  changePerson(db, { name: "Lee Park", new_name: "Lee Parks", role: "Head of Marketing" });
  expect(listPeople(db).map((p) => [p.name, p.role, p.can_sign])).toEqual([["Ana Ruiz", "Finance Analyst", false], ["Sam Cole", "Finance Director", true], ["Lee Parks", "Head of Marketing", true]]);
  expect(events(db, "person_changed")).toEqual([{ from: "Lee Park", to: "Lee Parks", role: "Head of Marketing" }]);
  expect(refusal(() => changePerson(db, { name: "Lee Parks", new_name: "Sam Cole" })).message).toBe("Sam Cole is already on this desk.");
  expect(refusal(() => changePerson(db, { name: "Nobody", new_name: "X" })).status).toBe(404);
});

test("open, unsigned work takes a fixed name with it, and each receipt logs the fix", () => {
  const db = desk();
  const receipt = createReceipt(db, draft({ checks: [{ name: "Totals tie out", result: "passed", by: "Ana Ruiz" }] }));
  const other = createReceipt(db, draft({ made_by: { name: "Lee Park" } }));
  expect(changePerson(db, { name: "Ana Ruiz", new_name: "Ana Ruiz-Lopez" })).toEqual({ receipts: 1 });
  const doc = getReceipt(db, receipt.id)!.doc;
  expect(doc.work.made_by).toEqual({ name: "Ana Ruiz-Lopez" });
  expect(doc.checks).toEqual([{ name: "Totals tie out", result: "passed", by: "Ana Ruiz-Lopez" }]);
  expect(JSON.stringify(doc)).not.toContain('"Ana Ruiz"');
  // Only the exact name moves. The other receipt and the title are as they were.
  expect(getReceipt(db, other.id)!.doc.work.made_by).toEqual({ name: "Lee Park" });
  expect(doc.work.title).toBe("Q4 forecast");
  expect(eventsFor(db, receipt.id).map((e) => e.type)).toEqual(["made", "name_fixed"]);
  expect(events(db, "person_changed")).toEqual([{ from: "Ana Ruiz", to: "Ana Ruiz-Lopez", role: null, receipts: [receipt.id] }]);
});

test("once signed or withdrawn work names someone, their name doesn't change, but their role still can", () => {
  const db = desk();
  // Low-risk work is signed by its maker.
  const receipt = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Ana Ruiz", next: { finished: true } });
  const before = JSON.stringify(getReceipt(db, receipt.id)!.doc);
  const refused = refusal(() => changePerson(db, { name: "Ana Ruiz", new_name: "Ana Ruiz-Lopez" }));
  expect(refused.status).toBe(409);
  expect(refused.message).toBe("Ana Ruiz is named on 1 receipt that was signed or withdrawn, and what's on record doesn't change. To use a new name from now on, add it as a new person, then mark Ana Ruiz as no longer here. Both names stay on record.");
  expect(listPeople(db)[0].name).toBe("Ana Ruiz");
  changePerson(db, { name: "Ana Ruiz", role: "Senior Analyst" });
  expect(listPeople(db)[0]).toEqual({ name: "Ana Ruiz", role: "Senior Analyst", can_sign: false });
  expect(JSON.stringify(getReceipt(db, receipt.id)!.doc)).toBe(before);
  // Work withdrawn before anyone signed it is on record too.
  const dropped = createReceipt(db, draft({ made_by: { name: "Lee Park" } }));
  withdrawReceipt(db, dropped.id, { reason: "Started by mistake.", by: "Lee Park" });
  expect(refusal(() => changePerson(db, { name: "Lee Park", new_name: "Lee Parks" })).message).toMatch(/^Lee Park is named on 1 receipt that was signed or withdrawn/);
});

test("someone marked as no longer here leaves every picker, and stays on everything they signed", () => {
  const db = desk();
  const signed = stampReceipt(db, createReceipt(db, draft({ made_by: { name: "Sam Cole" } })).id, { approver: "Sam Cole", next: { finished: true } });
  const before = JSON.stringify(getReceipt(db, signed.id)!.doc);
  const open = createReceipt(db, draft({ title: "Open work" }));

  setPersonHere(db, { name: "Sam Cole", here: false });
  expect(listPeople(db).map((p) => p.name)).toEqual(["Ana Ruiz", "Lee Park"]);
  expect(listEveryone(db).find((p) => p.name === "Sam Cole")!.left_at).toMatch(/^\d{4}-/);
  expect(events(db, "person_left")).toEqual([{ name: "Sam Cole" }]);

  // What they signed is untouched and still rechecks.
  expect(JSON.stringify(getReceipt(db, signed.id)!.doc)).toBe(before);
  expect(recheckReceipt(db, signed.id)).toEqual({ ok: true, changed: [] });
  expect(readReceipt(db, signed.id)!.approved_by).toMatchObject({ name: "Sam Cole", role: "Finance Director" });
  expect(eventsFor(db, signed.id).map((e) => e.type)).toEqual(["made", "stamped"]);

  // They can't sign or be given anything new.
  expect(JSON.stringify(refusal(() => stampReceipt(db, open.id, { approver: "Sam Cole", next: { finished: true } })).fields)).toMatch(/isn't on your list of people/);
  expect(refusal(() => createReceipt(db, draft({ checks: [{ name: "Totals", result: "failed", by: "Ana Ruiz" }], next: { action: "Fix it", owner: "Sam Cole" } }))).status).toBe(422);
  // Adding the same name again is refused, so there's never two of them.
  expect(refusal(() => savePersonOnDesk(db, { name: "Sam Cole", role: "Back", can_sign: true })).message).toBe("Sam Cole is on this desk as no longer here. Bring them back instead of adding them again.");

  setPersonHere(db, { name: "Sam Cole", here: true });
  expect(listPeople(db).map((p) => p.name)).toEqual(["Ana Ruiz", "Sam Cole", "Lee Park"]);
  expect(events(db, "person_back")).toEqual([{ name: "Sam Cole" }]);
});

test("the desk always keeps someone on it, and someone who can sign", () => {
  const db = desk();
  setPersonHere(db, { name: "Lee Park", here: false });
  expect(refusal(() => setPersonHere(db, { name: "Sam Cole", here: false })).message).toBe("Sam Cole is the only named approver. Make someone else a named approver first, or work that needs one could never be signed.");
  setPersonHere(db, { name: "Ana Ruiz", here: false });
  expect(refusal(() => setPersonHere(db, { name: "Sam Cole", here: false })).message).toBe("Add someone else first. A desk needs at least one person on it.");
  expect(listPeople(db).map((p) => p.name)).toEqual(["Sam Cole"]);
});

test("nobody is ever deleted, whatever code asks", () => {
  const db = desk();
  expect(() => db.prepare("DELETE FROM people WHERE name = 'Lee Park'").run()).toThrow(/no longer here, not deleted/);
  expect(listEveryone(db)).toHaveLength(3);
});
