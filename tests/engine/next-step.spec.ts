import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { checkProof } from "../../scripts/proof-checker.mjs";
import { backUpDesk, restoreDesk } from "../../src/engine/backup.mjs";
import { fileAgentDraft } from "../../src/engine/agents";
import { closeAll, deskDb, demoDb } from "../../src/engine/datasets";
import { activePreset, createReceipt, markNextStep, readAll, readReceipt, recheckReceipt, Refused, stampReceipt, withdrawReceipt, type Draft } from "../../src/engine/desk";
import { getSalts, listEvents, listPeople, savePerson } from "../../src/engine/records";
import { proofOf, verify } from "../../src/engine/verify";
import { dateOnly } from "../../src/lib/format";
import { plainVerifyFacts } from "../../src/lib/plain-verify";
import { redact } from "../../src/lib/redact";
import { verifyPath } from "../../src/lib/verify-link";
import { waitingFor, waitingOn } from "../../src/lib/waiting";
import { nextStepDone, type Receipt } from "../../src/lib/types";

// A next step marked done: a person says so, and it chains onto the seal like a withdrawal does, under the same
// receipts/addendum/v1 tag. What was signed doesn't change, so the receipt rechecks exactly as before.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `next-step-${process.pid}-${folder}`);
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

const draft = (title = "Q4 forecast") =>
  ({
    title,
    summary: "A forecast.",
    kind: "financial_forecast",
    team: "Finance",
    made_by: { name: "Ana Ruiz" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Ledger", url: "https://example.com/ledger", checked: true, checked_by: "Ana Ruiz", private: false }],
    checks: [{ name: "Totals tie out", result: "passed", by: "Ana Ruiz" }],
    cost: { total_usd: 12.5, private: false },
  }) as unknown as Draft;
const next = { action: "Share it with the board", owner: "Ana Ruiz", by: "2026-12-01" };

function signed(db: ReturnType<typeof desk>, title?: string) {
  return stampReceipt(db, createReceipt(db, draft(title)).id, { approver: "Sam Cole", next });
}

const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(Refused);
    return (error as Refused).message;
  }
  throw new Error("Expected a refusal.");
};

test("mark done, undo, mark done again: each is a dated, named note on the chain, and the seal never moves", () => {
  const db = desk();
  const receipt = signed(db);
  const digest = receipt.stamp!.digest;
  const people = listPeople(db);
  const preset = activePreset(db);
  expect(waitingFor(readReceipt(db, receipt.id)!, "Ana Ruiz", people, preset)).toBe("next");

  const first = markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" });
  expect(first).toMatchObject({ field: "next_step", value: { done: true, private: false }, by: "Ana Ruiz" });
  let now = readReceipt(db, receipt.id)!;
  expect(nextStepDone(now)).toEqual({ by: "Ana Ruiz", at: first.at });
  expect(waitingFor(now, "Ana Ruiz", people, preset)).toBeNull();
  expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });

  const undo = markNextStep(db, receipt.id, { done: false, by: "Sam Cole" });
  expect(undo.value).toEqual({ done: false, private: false });
  now = readReceipt(db, receipt.id)!;
  expect(nextStepDone(now)).toBeNull();
  expect(waitingFor(now, "Ana Ruiz", people, preset)).toBe("next");

  const again = markNextStep(db, receipt.id, { done: true, by: "Sam Cole" });
  now = readReceipt(db, receipt.id)!;
  expect(nextStepDone(now)).toEqual({ by: "Sam Cole", at: again.at });
  expect(now.addenda!.map((addendum) => addendum.field)).toEqual(["next_step", "next_step", "next_step"]);
  // Each one chains onto the one before, and the first onto the fingerprint. What was signed is the same.
  expect(now.stamp!.digest).toBe(digest);
  expect(now.next).toEqual(next);
  expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });
  expect(checkProof(proofOf(now, getSalts(db, receipt.id)), digest)).toEqual([]);

  const events = listEvents(db).filter((event) => event.receipt_id === receipt.id).map((event) => [event.type, event.actor]);
  expect(events.slice(-3)).toEqual([
    ["next_step_done", "Ana Ruiz"],
    ["next_step_undone", "Sam Cole"],
    ["next_step_done", "Sam Cole"],
  ]);
});

test("marking it the way it already is, or a step that isn't there, changes nothing", () => {
  const db = desk();
  const receipt = signed(db);
  expect(refusal(() => markNextStep(db, receipt.id, { done: false, by: "Ana Ruiz" }))).toBe("This next step isn't marked done, so there's nothing to undo.");
  markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" });
  expect(refusal(() => markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" }))).toBe("This next step is already marked done.");
  expect(refusal(() => markNextStep(db, receipt.id, { done: "yes", by: "Ana Ruiz" }))).toBe("Say whether the next step is done.");
  expect(refusal(() => markNextStep(db, receipt.id, { done: false, by: "Someone New" }))).toBe("Pick who is marking it from your list of people.");

  const open = createReceipt(db, draft("Still open"));
  expect(refusal(() => markNextStep(db, open.id, { done: true, by: "Ana Ruiz" }))).toBe("Only signed work has a next step to mark done.");
  const finished = stampReceipt(db, createReceipt(db, draft("All done")).id, { approver: "Sam Cole", next: { finished: true } });
  expect(refusal(() => markNextStep(db, finished.id, { done: true, by: "Ana Ruiz" }))).toBe("This receipt has no next step to mark done.");
  expect(refusal(() => markNextStep(db, "r-nothere", { done: true, by: "Ana Ruiz" }))).toBe("There's no receipt with that id.");

  const pulled = signed(db, "Pulled");
  withdrawReceipt(db, pulled.id, { reason: "Wrong numbers.", by: "Sam Cole" });
  expect(refusal(() => markNextStep(db, pulled.id, { done: true, by: "Ana Ruiz" }))).toBe("This work was withdrawn, so its next step isn't in force any more.");
  expect(readReceipt(db, receipt.id)!.addenda).toHaveLength(1);
});

test("an AI agent can't mark a next step done. It can say so in a draft, and a person marks it", () => {
  const db = desk();
  const receipt = signed(db);
  const filed = fileAgentDraft(db, "claude-code", "mcp", { title: "Board pack sent", asked: "Send the forecast to the board, then say it's done.", kind: "internal_briefing", parent_receipt: receipt.id });
  const agent = readReceipt(db, filed.id)!.work.filed_by!.agent;
  expect(refusal(() => markNextStep(db, receipt.id, { done: true, by: agent }))).toBe("Only a person at the desk can mark a next step done. An AI agent can say so in a draft, and a person marks it.");
  expect(nextStepDone(readReceipt(db, receipt.id)!)).toBeNull();
  // The agent's draft is there for a person to read. Marking it done is still theirs to do.
  markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" });
  expect(nextStepDone(readReceipt(db, receipt.id)!)?.by).toBe("Ana Ruiz");
});

test("on Larkmoor, a finished step leaves Waiting on me, and every sample seal still rechecks", () => {
  const db = demoDb();
  const people = listPeople(db);
  const preset = activePreset(db);
  const ids = (list: Receipt[]) => list.map((receipt) => receipt.id).sort();
  expect(ids(waitingOn(readAll(db), "Ben Aldous", people, preset).next)).toEqual(["r-1032", "r-1037", "r-1038"]);
  markNextStep(db, "r-1032", { done: true, by: "Ben Aldous" });
  expect(ids(waitingOn(readAll(db), "Ben Aldous", people, preset).next)).toEqual(["r-1037", "r-1038"]);

  const sealed = readAll(db).filter((receipt) => receipt.status === "stamped" && receipt.provenance !== "rebuilt");
  expect(sealed.length).toBe(8);
  for (const receipt of sealed) expect(recheckReceipt(db, receipt.id), receipt.id).toEqual({ ok: true, changed: [] });
});

test("the mark survives a backup and a restore, still chained, and a later mark after the backup is gone", async () => {
  const db = desk();
  const receipt = signed(db);
  const mark = markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" });
  const { name } = await backUpDesk();
  markNextStep(db, receipt.id, { done: false, by: "Sam Cole" });
  expect(nextStepDone(readReceipt(db, receipt.id)!)).toBeNull();

  await restoreDesk(name);
  const restored = readReceipt(db, receipt.id)!;
  expect(restored.addenda).toEqual([mark]);
  expect(nextStepDone(restored)).toEqual({ by: "Ana Ruiz", at: mark.at });
  expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });
  // The chain goes on from the restored record, as if nothing happened in between.
  markNextStep(db, receipt.id, { done: false, by: "Sam Cole" });
  expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });
});

test("the verify page says the next step was marked done, and when. A link copied after the mark pins it", () => {
  const db = desk();
  const receipt = signed(db);
  const before = verifyPath(readReceipt(db, receipt.id)!);
  const mark = markNextStep(db, receipt.id, { done: true, by: "Ana Ruiz" });
  const now = readReceipt(db, receipt.id)!;

  const found = verify(receipt.id);
  if (!found || found === "cant_check") throw new Error("Expected a verify result.");
  expect(found.result.state).toBe("ok");
  const shown = redact(now);
  expect(shown.addenda?.[0]).toMatchObject({ field: "next_step", value: { done: true, private: false }, by: "Ana Ruiz", at: mark.at });
  const facts = plainVerifyFacts(shown, "Test Co", found.result, found.today).facts as string[];
  expect(facts).toContain(`Its next step was marked done on ${dateOnly(mark.at)}.`);

  // The old link still says yes. A link copied now pins the mark, so taking it off later would show.
  expect(before).toBe(`/verify/${receipt.id}?fp=${receipt.stamp!.digest}`);
  expect(verifyPath(now)).toBe(`/verify/${receipt.id}?fp=${receipt.stamp!.digest}&n=1&head=${mark.hash}`);

  // Undone, the verify page stops saying it's done.
  markNextStep(db, receipt.id, { done: false, by: "Ana Ruiz" });
  const after = verify(receipt.id);
  if (!after || after === "cant_check") throw new Error("Expected a verify result.");
  const undone = plainVerifyFacts(redact(readReceipt(db, receipt.id)!), "Test Co", after.result, after.today).facts as string[];
  expect(undone.some((fact) => fact.startsWith("Its next step was marked done"))).toBe(false);
});
