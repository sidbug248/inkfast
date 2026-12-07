import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import { backUpDesk, listBackups } from "../../src/engine/backup.mjs";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { createReceipt, editReceipt, readAll, readReceipt, recheckAll, Refused, stampReceipt, withdrawReceipt } from "../../src/engine/desk";
import { appendAddendum, getFile, getReceipt, getRescue, insertReceipt, listPeople, listRescues, putSalts, savePerson, setSetting, type Stored } from "../../src/engine/records";
import { bringInPilot, reviewOnDesk } from "../../src/engine/rescue";
import { APPLICATION_ID, MIGRATIONS, openDatabase, SCHEMA_VERSION } from "../../src/engine/schema.mjs";
import { seedLarkmoor } from "../../src/engine/seed";
import { verify } from "../../src/engine/verify";
import { kinds } from "../../src/lib/policies";
import { logTotal, readPilot } from "../../src/lib/rescue-import";
import { isGap } from "../../src/lib/types";
import { csvBody, PILOT_FOLDER, pilotBody } from "../support/pilot";

// Cleanup deletes only the folder built here, never a value read back from the environment.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `rescue-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function desk() {
  const db = deskDb();
  savePerson(db, { name: "Dana Okafor", role: "Controller", can_sign: true });
  savePerson(db, { name: "Sam Ortiz", role: "AP Lead", can_sign: false });
  setSetting(db, "clock", "2026-11-11T15:00:00.000Z");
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

const log = readFileSync(join(PILOT_FOLDER, "pilot-log.csv"), "utf8");
const spend = readFileSync(join(PILOT_FOLDER, "invoices", "spend-aug-oct.csv"), "utf8");

test.describe("reading what the pilot left behind", () => {
  const read = () => readPilot({ log: { name: "pilot-log.csv", text: log }, spend: { name: "spend-aug-oct.csv", text: spend }, files: pilotBody().files as never, kinds });

  test("one piece of work per row, with the empty row and the unreadable cost named", () => {
    const result = read();
    expect(result.refused).toBeNull();
    expect(result.pieces.map((piece) => piece.title)).toEqual(["Prompt set for invoice coding", "First 200 coded invoices", "Second batch, 640 invoices", "Status update for the CFO", "Last run"]);
    expect(result.pieces.map((piece) => piece.date)).toEqual(["2026-08-04", "2026-08-18", "2026-09-02", "2026-09-15", "2026-10-02"]);
    expect(result.skipped).toEqual([{ file: "pilot-log.csv", line: 6, text: "It's blank, so it isn't one of the rows read." }]);
    expect(result.problems).toEqual([{ file: "pilot-log.csv", line: 5, text: 'The cost says "TBD", which isn\'t a number, so the cost stays blank.' }]);
    // 08/18 can only be month first, so there's nothing to ask.
    expect(result.date_question).toBeNull();
  });

  test("columns that look like a verdict, and columns with no field, are listed as not used", () => {
    const { mapping } = read().log!;
    expect(mapping.unused).toEqual([
      { column: "Risk", why: "Policy sets the tier, so Inkfast never reads one from an import. What the log said is shown on each receipt as the log's words." },
      { column: "Owner's comments", why: "Inkfast has no field for this. To keep it, rename the column to Summary and bring the file back." },
    ]);
    expect(mapping.used.map((entry) => entry.column)).toEqual(["Date", "What was made", "Kind of work", "Tool", "Who", "Sources", "Checks", "Approved by", "Cost", "Outcome", "Next step", "Files"]);
    expect(mapping.used.find((entry) => entry.column === "Approved by")!.becomes).toBe("A note. Not a signature.");
  });

  test("each kind word is matched only by exact name, and the rest wait for a person", () => {
    expect(read().log!.kinds).toEqual([
      { word: "AP coding", rows: 3, by_name: null, chosen: "not_sure" },
      { word: "forecast", rows: 1, by_name: null, chosen: "not_sure" },
      { word: "vendor review", rows: 1, by_name: "vendor_review", chosen: "vendor_review" },
    ]);
  });

  test("spend is added up in cents from the spend sheet, and the log's total says how many pieces it comes from", () => {
    const result = read();
    expect(result.spend).toEqual({ name: "spend-aug-oct.csv", cents: 442000, lines: 3, first: "2026-08-01", last: "2026-10-01", date_column: "Date", amount_column: "Amount", refunds: 0 });
    expect(logTotal(result.pieces)).toEqual({ cents: 418000, from: 4, of: 5 });
  });

  test("names in the log stay words, sources stay unchecked, and files are matched by exact name", () => {
    const [first, second] = read().pieces;
    expect(second.made_by).toBe("Jordan Lee");
    expect(second.approved_by).toBe("Dana Okafor");
    expect(second.claims).toEqual({ tier: "low" });
    expect(second.sources).toEqual([{ title: "July invoice batch.xlsx", file: expect.objectContaining({ name: "July invoice batch.xlsx", folder: "invoice-pilot/inputs" }) }]);
    expect(second.files.map((file) => file.name)).toEqual(["July coded.xlsx"]);
    expect(first.files.map((file) => file.group)).toEqual(["prompt"]);
  });

  test("other money is skipped, refunds subtract, and a date that could be either way is asked about once", () => {
    const result = readPilot({
      log: { name: "log.csv", text: "When,Work,Spend\n03/04/2026,One,10\n05/06/2026,Two,€40\n" },
      spend: { name: "card.csv", text: "Posted,Merchant,Charge\n03/04/2026,OpenAI,$100\n03/09/2026,OpenAI,(25.00)\n04/02/2026,Mistral,EUR 30\n" },
      files: [],
      kinds,
    });
    expect(result.date_question).toEqual({ example: "03/04/2026", mdy: "Mar 4, 2026", dmy: "Apr 3, 2026" });
    expect(result.spend).toMatchObject({ cents: 7500, lines: 2, refunds: 1 });
    expect(result.skipped).toEqual([{ file: "card.csv", line: 4, text: 'It\'s in another currency ("EUR 30"). Inkfast only adds up dollars.' }]);
    expect(result.problems).toEqual([{ file: "log.csv", line: 3, text: 'The cost says "€40", which isn\'t in dollars, so the cost stays blank.' }]);
    const dayFirst = readPilot({ log: { name: "log.csv", text: "When,Work\n03/04/2026,One\n" }, files: [], kinds, answers: { date_order: "dmy" } });
    expect(dayFirst.pieces[0].date).toBe("2026-04-03");
  });

  test("the template's own example row is skipped if it comes back unchanged", async () => {
    const { classify, templateCsv } = await import("../../src/lib/rescue-import");
    // Step 2 counts a log the way the review does: the example row and empty rows aren't work.
    expect(classify(`${templateCsv()}2026-09-01,Real work,,,,,,,,,,,,,\r\n,,,,,,,,,,,,,,\r\n2026-09-02,More work,,,,,,,,,,,,,\r\n`)).toEqual({ as: "log", rows: 2 });
    expect(classify(log)).toEqual({ as: "log", rows: 5 });
    expect(templateCsv().split("\r\n")[0]).toContain("What was made,Summary,Kind of work");
    const result = readPilot({ log: { name: "template.csv", text: `${templateCsv()}2026-09-01,Real work,What it was in a sentence.,,,,,,,,,,,,\r\n` }, files: [], kinds });
    expect(result.pieces.map((piece) => [piece.title, piece.summary])).toEqual([["Real work", "What it was in a sentence."]]);
    expect(result.skipped).toEqual([{ file: "template.csv", line: 2, text: "It's the template's example row, unchanged." }]);
    expect(result.problems).toEqual([]);
    // A log saved from the first template, which had no Summary column, still has its example row recognized.
    const older = "Date,What was made,Kind of work,Tool,Made by,Sources,Checks,Approved by,Cost,Hours,Outcome,Next step,Next owner,Files\r\n" +
      '2026-08-18,First 200 coded invoices,Internal analysis,ChatGPT,Jordan Lee,July invoice batch.xlsx,"Spot check of 40, 34 right",Dana Okafor,1250,6,,,,\r\n' +
      "2026-09-01,Real work,,,,,,,,,,,,\r\n";
    const old = readPilot({ log: { name: "old.csv", text: older }, files: [], kinds });
    expect(old.pieces.map((piece) => piece.title)).toEqual(["Real work"]);
    expect(old.skipped).toEqual([{ file: "old.csv", line: 2, text: "It's the template's example row, unchanged." }]);
  });
});

test.describe("bringing a pilot in", () => {
  test("keeps the rescue, the two spreadsheets byte for byte, and one rebuilt receipt per piece", () => {
    const db = desk();
    const record = bringInPilot(db, "desk", pilotBody() as never);
    expect(record.id).toMatch(/^p-[a-z2-7]{16}$/);
    expect(record.receipts).toHaveLength(5);
    expect(record.pilot).toEqual({ name: "Invoice Coding Assistant", purpose: "Code supplier invoices to the right account, so accounts payable can close the month faster.", team: "Finance", lead: "Dana Okafor", budget_usd: 3000 });
    expect(record.brought_in_by).toBe("Dana Okafor");
    expect(listRescues(db).map((row) => row.state)).toEqual(["draft"]);
    expect(getFile(db, record.log!.sha256)!.bytes).toEqual(new Uint8Array(readFileSync(join(PILOT_FOLDER, "pilot-log.csv"))));
    expect(getFile(db, record.spend!.sha256)!.bytes).toEqual(new Uint8Array(readFileSync(join(PILOT_FOLDER, "invoices", "spend-aug-oct.csv"))));
    // Every other file is noted by fingerprint and stays where you keep it.
    const pdf = record.files.find((file) => file.name === "AP coding guide 2025.pdf")!;
    expect(pdf.group).toBe("document");
    // The folder decides before the name does: an invoice batch in the inputs folder is a document, not spend.
    expect(record.files.find((file) => file.name === "July invoice batch.xlsx")!.group).toBe("document");
    expect(record.files.filter((file) => file.group === "spend").map((file) => file.name).sort()).toEqual(["Spend to date.xlsx", "invoice-september.pdf", "spend-aug-oct.csv"]);
    expect(getFile(db, pdf.sha256)).toBeUndefined();
    expect(record.files).toHaveLength(10);
  });

  test("a rebuilt receipt holds no tier, status, signature or budget, and keeps the log's claims as words", () => {
    const db = desk();
    const record = bringInPilot(db, "desk", pilotBody() as never);
    const stored = record.receipts.map((id) => getReceipt(db, id)!.doc);
    for (const doc of stored) {
      expect(doc.provenance).toBe("rebuilt");
      expect(doc.id).toMatch(/^rb-[a-z2-7]{16}$/);
      expect("status" in doc).toBe(false);
      expect("stamp" in doc).toBe(false);
      expect(doc.risk_tier).toEqual({ missing: true, reason: "The pilot ran without a policy, so nobody set a tier." });
      expect(doc.approved_by).toEqual({ missing: true, reason: "No record of anyone signing this." });
      if (!isGap(doc.cost)) expect(doc.cost.budget_usd).toBeUndefined();
    }
    const second = stored[1];
    expect(second.rebuilt).toMatchObject({ rescue: record.id, from: "pilot_log", row: 3, dated: "2026-08-18", claims: { tier: "low", approved_by: "Dana Okafor", checks: "Spot check of 40 against the controller's coding, 34 right" } });
    expect(second.checks).toEqual({ missing: true, reason: "Nothing was checked on this desk. The pilot log describes a check." });
    expect(second.cost).toEqual({ total_usd: 1250, private: false });
    expect(second.work.made_by).toEqual({ name: "Jordan Lee" });
    expect((second.sources as { checked: boolean }[])[0].checked).toBe(false);
    expect(stored[3].cost).toEqual({ missing: true, reason: "The pilot log says \u201cTBD\u201d here, which isn't a cost Inkfast can read." });
    expect(stored[2].sources).toEqual({ missing: true, reason: "The pilot log left this blank." });
    expect(stored[4].next).toEqual({ missing: true, reason: "The pilot log names a next step, but nobody to own it." });
    expect(stored[4].rebuilt!.claims.next).toBe("Decide whether to keep going");
    // Read back, a rebuilt receipt needs fixing and has no stamp, whatever anyone stored.
    const read = readReceipt(db, record.receipts[1])!;
    expect(read.status).toBe("needs_fix");
    expect(read.stamp).toBeNull();
  });

  test("names in the log are never added to your people", () => {
    const db = desk();
    bringInPilot(db, "desk", pilotBody() as never);
    expect(listPeople(db).map((person) => person.name)).toEqual(["Dana Okafor", "Sam Ortiz"]);
  });

  test("a kind word means what the person said it means, and that choice is recorded with who and when", () => {
    const db = desk();
    const record = bringInPilot(db, "desk", pilotBody({ answers: { kinds: { "AP coding": "internal_analysis", forecast: "not_a_kind" } }, by: "Sam Ortiz" }) as never);
    const docs = record.receipts.map((id) => getReceipt(db, id)!.doc);
    expect(docs.map((doc) => doc.work.kind)).toEqual(["internal_analysis", "internal_analysis", "internal_analysis", "not_sure", "vendor_review"]);
    expect(docs[0].rebuilt!.kind).toEqual({ word: "AP coding", how: "matched", by: "Sam Ortiz", at: "2026-11-11T15:00:00.000Z" });
    expect(docs[3].rebuilt!.kind).toEqual({ word: "forecast", how: "not_sure" });
    expect(docs[4].rebuilt!.kind).toEqual({ word: "vendor review", how: "by_name" });
    expect(record.kinds.find((row) => row.word === "AP coding")!.chosen).toBe("internal_analysis");
  });

  test("a log with tier, status, stamp and signature columns sets none of them", () => {
    const db = desk();
    const text = "What was made,Tier,Status,Stamp,Approved,Signed,Risk level\nThe work,low,approved,STAMPED,yes,Dana Okafor,low\n";
    const record = bringInPilot(db, "desk", pilotBody({ files: [], csvs: [csvBody("log.csv", text)] }) as never);
    const doc = getReceipt(db, record.receipts[0])!.doc;
    expect(doc.risk_tier).toEqual({ missing: true, reason: "The pilot ran without a policy, so nobody set a tier." });
    expect(doc.approved_by).toEqual({ missing: true, reason: "No record of anyone signing this." });
    expect(doc.rebuilt!.claims).toEqual({ tier: "low", status: "approved", signed: "STAMPED" });
    expect(record.unused.map((entry) => entry.column)).toEqual(["Tier", "Status", "Stamp", "Approved", "Signed", "Risk level"]);
    const read = readReceipt(db, record.receipts[0])!;
    expect(read.status).toBe("needs_fix");
    expect(read.stamp).toBeNull();
  });

  test("a rebuilt receipt can't be signed, changed, withdrawn or verified", () => {
    const db = desk();
    const [id] = bringInPilot(db, "desk", pilotBody() as never).receipts;
    expect(refusal(() => stampReceipt(db, id, { approver: "Dana Okafor", next: { action: "Ship", owner: "Dana Okafor" } })).message).toMatch(/rebuilt receipt/);
    expect(refusal(() => editReceipt(db, id, { title: "Changed" }, 1)).message).toMatch(/rebuilt receipt/);
    expect(refusal(() => withdrawReceipt(db, id, { reason: "No", by: "Dana Okafor" })).message).toMatch(/rebuilt receipt/);
    expect(verify(id)).toBeNull();
    // And rebuilt work never counts on This week or Cost per outcome, which read live work only.
    expect(readAll(db).filter((receipt) => receipt.provenance === "live")).toHaveLength(0);
  });

  test("the database itself refuses a rebuilt receipt with a tier, status, stamp, signature or budget, whatever code asks", () => {
    const db = desk();
    const [id] = bringInPilot(db, "desk", pilotBody() as never).receipts;
    const clean = getReceipt(db, id)!.doc;
    const variants: [string, Stored, "open" | "stamped"][] = [
      ["tier", { ...clean, id: "rb-a", risk_tier: { level: "low", set_by: "policy", policy: "standard", rule: "x" } }, "open"],
      ["tier without a gap", { ...clean, id: "rb-b", risk_tier: { reason: "x" } as never }, "open"],
      ["status", { ...clean, id: "rb-c", status: "recorded" }, "open"],
      ["stamp", { ...clean, id: "rb-d", stamp: { mark: "D.O.", algorithm: "sha-256", digest: "0".repeat(64), stamped_at: "2026-11-11T00:00:00Z" } }, "open"],
      ["signature", { ...clean, id: "rb-e", approved_by: { name: "Dana Okafor", at: "2026-11-11T00:00:00Z" } }, "open"],
      ["budget", { ...clean, id: "rb-f", cost: { total_usd: 5, budget_usd: 200, private: false } }, "open"],
      ["stamped state", { ...clean, id: "rb-g" }, "stamped"],
    ];
    for (const [what, doc, state] of variants) {
      expect(() => insertReceipt(db, state, doc), what).toThrow(/rebuilt receipt holds no tier|CHECK constraint/);
    }
    expect(() => db.prepare("UPDATE receipts SET doc = json_set(doc, '$.work.title', 'x') WHERE id = ?").run(id)).toThrow(/does not change/);
    expect(() => db.prepare("UPDATE receipts SET state = 'stamped' WHERE id = ?").run(id)).toThrow(/does not change/);
    expect(() => putSalts(db, id, { work: "00" })).toThrow(/never stamped/);
    expect(() => appendAddendum(db, id, 0, { field: "outcome", value: { summary: "x", private: false }, by: "Dana Okafor", at: "2026-11-11", hash: "0" })).toThrow(/after the fact/);
    expect(() => db.prepare("DELETE FROM rescues").run()).toThrow(/set aside, not deleted/);
    // A live receipt can't be turned into a rebuilt one either.
    const live = createReceipt(db, { title: "Live work", kind: "internal_briefing", made_by: { name: "Sam Ortiz" }, made_with: [{ tool: "Claude" }], sources: [], checks: [], cost: { total_usd: 3, private: false } });
    expect(() => db.prepare("UPDATE receipts SET doc = json_set(doc, '$.provenance', 'rebuilt') WHERE id = ?").run(live.id)).toThrow(/does not change/);
  });

  test("refuses on Larkmoor, without a lead from your people, or with nothing brought in", () => {
    const db = desk();
    expect(refusal(() => bringInPilot(db, "demo", pilotBody() as never)).message).toBe("Larkmoor is a sample. Bring a pilot in on your own desk.");
    const noLead = refusal(() => bringInPilot(db, "desk", pilotBody({ pilot: { name: "X", lead: "Jordan Lee" } }) as never));
    expect(noLead.fields).toEqual({ lead: "Pick who is leading the rescue from your people.", by: "Pick who is bringing this in from your people." });
    expect(refusal(() => bringInPilot(db, "desk", pilotBody({ pilot: { lead: "Dana Okafor" } }) as never)).fields.name).toBe("Say what the pilot was called.");
    expect(refusal(() => bringInPilot(db, "desk", pilotBody({ pilot: { name: "X", lead: "Dana Okafor", budget: "lots" } }) as never)).fields.budget).toMatch(/number of dollars/);
    expect(refusal(() => bringInPilot(db, "desk", pilotBody({ files: [], csvs: [] }) as never)).message).toMatch(/Choose what the pilot left behind/);
    expect(listRescues(db)).toHaveLength(0);
  });

  test("an ambiguous date has to be answered before anything is kept", () => {
    const db = desk();
    const csvs = [csvBody("log.csv", "Date,What was made\n03/04/2026,One\n")];
    expect(refusal(() => bringInPilot(db, "desk", pilotBody({ files: [], csvs }) as never)).message).toBe("Say which way your dates run: is 03/04/2026 Mar 4, 2026 or Apr 3, 2026?");
    const record = bringInPilot(db, "desk", pilotBody({ files: [], csvs, answers: { date_order: "dmy" } }) as never);
    expect(getReceipt(db, record.receipts[0])!.doc.rebuilt!.dated).toBe("2026-04-03");
  });

  test("the review keeps nothing", () => {
    const db = desk();
    const { read, sheets } = reviewOnDesk(db, "desk", pilotBody() as never);
    expect(sheets.map((sheet) => [sheet.name, sheet.as])).toEqual([["spend-aug-oct.csv", "spend"], ["pilot-log.csv", "log"]]);
    expect(read.pieces).toHaveLength(5);
    expect(listRescues(db)).toHaveLength(0);
    expect(readAll(db)).toHaveLength(0);
  });

  test("a backup holds the rescue and its spreadsheets", async () => {
    const db = desk();
    const record = bringInPilot(db, "desk", pilotBody() as never);
    await backUpDesk(new Date("2026-11-11T16:00:00Z"));
    const [backup] = listBackups();
    const copy = new DatabaseSync(join(scratch, "backups", backup.name), { readOnly: true });
    expect((copy.prepare("SELECT count(*) AS n FROM rescues").get() as { n: number }).n).toBe(1);
    expect((copy.prepare("SELECT count(*) AS n FROM files WHERE sha256 = ?").get(record.log!.sha256) as { n: number }).n).toBe(1);
    copy.close();
    expect(getRescue(db, record.id)!.doc.receipts).toEqual(record.receipts);
  });
});

test.describe("the desk's upgrade", () => {
  test("a desk written before rescues upgrades when it opens, and every stamp still rechecks", () => {
    const path = join(scratch, "old.db");
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    const old = openDatabaseAt(path, 1);
    seedLarkmoor(old);
    const before = recheckAll(old);
    const rows = (old.prepare("SELECT count(*) AS n FROM receipts").get() as { n: number }).n;
    old.close();
    expect(before.total).toBeGreaterThan(0);

    const upgraded = openDatabase(path);
    expect((upgraded.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4);
    // A whole copy of the desk as it was went into its backups first.
    expect(readdirSync(join(scratch, "backups")).filter((name) => name.endsWith("-before-migration.db"))).toHaveLength(1);
    expect((upgraded.prepare("SELECT count(*) AS n FROM receipts").get() as { n: number }).n).toBe(rows);
    expect(recheckAll(upgraded)).toEqual(before);
    expect((upgraded.prepare("SELECT count(*) AS n FROM rescues").get() as { n: number }).n).toBe(0);
    // Larkmoor's rebuilt receipts came through as they were, and now can't be changed.
    expect(() => upgraded.prepare("UPDATE receipts SET doc = doc WHERE provenance = 'rebuilt'").run()).toThrow(/does not change/);
    upgraded.close();
  });
});

/** A database at an older version, built from the migrations as they were then. */
function openDatabaseAt(path: string, version: number) {
  mkdirSync(scratch, { recursive: true });
  const db = new DatabaseSync(path);
  for (let i = 0; i < version; i += 1) db.exec(MIGRATIONS[i]);
  db.exec(`PRAGMA user_version = ${version}`);
  db.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
  return db;
}

