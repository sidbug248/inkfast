// Bringing in a stalled pilot: the server's half. It reads the spreadsheets again with its own code, so a page
// can never hand it a finished answer, then keeps the rescue, the two spreadsheets byte for byte, and one
// rebuilt receipt per piece of work, all in one transaction. Nothing here can set a tier, a status or a signature.
import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { DateOrder } from "@/lib/csv";
import { rescueKinds as kinds } from "@/lib/policies";
import { NOT_SURE } from "@/lib/policy";
import { classify, FILE_GROUPS, gap, readPilot, type BroughtFile, type FileGroup, type Missing, type Piece, type Read } from "@/lib/rescue-import";
import { todayIn } from "@/lib/rescue-plan";
import type { Cost, Gap, NextStep, Outcome, Rebuilt, RescueRecord, RescueState, Source, Tool } from "@/lib/types";
import { decisionsFor, nowOn, Refused } from "./desk";
import { getRescue, inTransaction, insertReceipt, insertRescue, listPeople, logEvent, putFile, updateRescue, type Stored } from "./records";

const MAX_CSV_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 5000;
const GROUPS = new Set<FileGroup>(FILE_GROUPS.map((group) => group.id));
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const isSha = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
/** 80 random bits, the same as a live receipt's id. */
function randomId(prefix: string) {
  let out = prefix;
  let bits = 0;
  let value = 0;
  for (const byte of randomBytes(10)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out;
}

/** A spreadsheet, as the person's Excel or Sheets saved it. UTF-8 if it is, otherwise the Windows code page old Excel uses. */
function decode(bytes: Buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

type Csv = { name: string; folder: string; bytes: Buffer; sha256: string; read_as: "log" | "spend" | "file" | undefined };

/** The request, checked. Every refusal says what to do, in words for the person who chose the files. */
function readRequest(db: DatabaseSync, body: Record<string, unknown>) {
  const rawFiles = Array.isArray(body.files) ? body.files : [];
  if (rawFiles.length > MAX_FILES) throw new Refused(422, `That's more than ${MAX_FILES.toLocaleString("en-US")} files. Bring in the folder that holds the pilot's work, not a whole drive.`);
  const files: BroughtFile[] = rawFiles.map((raw) => {
    const file = (raw ?? {}) as Record<string, unknown>;
    const name = text(file.name).slice(0, 260);
    const size = Number(file.size);
    if (!name || !isSha(file.sha256) || !Number.isSafeInteger(size) || size < 0) throw new Refused(422, "One of the files didn't come through. Choose them again.");
    const group = GROUPS.has(file.group as FileGroup) ? (file.group as FileGroup) : "other";
    return { name, folder: text(file.folder).slice(0, 500), size, sha256: file.sha256, group, ...(text(file.media_type) ? { media_type: text(file.media_type).slice(0, 100) } : {}) };
  });

  const rawCsvs = Array.isArray(body.csvs) ? body.csvs : [];
  if (rawCsvs.length > 20) throw new Refused(422, "That's more than 20 spreadsheets. Bring in the pilot log and the spend sheet, and leave the rest as files.");
  const csvs: Csv[] = rawCsvs.map((raw) => {
    const csv = (raw ?? {}) as Record<string, unknown>;
    if (typeof csv.base64 !== "string") throw new Refused(422, "A spreadsheet didn't come through. Choose it again.");
    const bytes = Buffer.from(csv.base64, "base64");
    if (bytes.length > MAX_CSV_BYTES) throw new Refused(422, `${text(csv.name) || "A spreadsheet"} is bigger than 20 MB. Save just the pilot's rows, and bring that in.`);
    const readAs = ["log", "spend", "file"].includes(String(csv.read_as)) ? (csv.read_as as Csv["read_as"]) : undefined;
    // The fingerprint is worked out here, from the bytes that arrived. What the page said doesn't count.
    return { name: text(csv.name).slice(0, 260) || "spreadsheet.csv", folder: text(csv.folder).slice(0, 500), bytes, sha256: createHash("sha256").update(bytes).digest("hex"), read_as: readAs };
  });

  const answers = (body.answers ?? {}) as { date_order?: unknown; kinds?: unknown };
  const dateOrder = answers.date_order === "dmy" || answers.date_order === "mdy" ? (answers.date_order as DateOrder) : undefined;
  const kindAnswers: Record<string, string> = {};
  if (answers.kinds && typeof answers.kinds === "object") {
    for (const [word, choice] of Object.entries(answers.kinds as Record<string, unknown>)) {
      if (typeof choice === "string" && (choice === NOT_SURE || kinds.some((kind) => kind.id === choice))) kindAnswers[word] = choice;
    }
  }
  return { files, csvs, answers: { date_order: dateOrder, kinds: kindAnswers } };
}

/** What each spreadsheet is read as: the person's choice, or what its columns look like. One log and one spend sheet at most. */
function sortCsvs(csvs: Csv[]) {
  const looks = csvs.map((csv) => ({ csv, text: decode(csv.bytes), seen: classify(decode(csv.bytes)) }));
  let log: (typeof looks)[number] | undefined;
  let spend: (typeof looks)[number] | undefined;
  const sheets = looks.map((entry) => {
    let as = entry.csv.read_as ?? entry.seen.as;
    if (as === "log") {
      if (log && entry.csv.read_as === "log") throw new Refused(422, "Pick one pilot log. Read the other as a file.");
      if (log) as = "file";
      else log = entry;
    }
    if (as === "spend") {
      if (spend && entry.csv.read_as === "spend") throw new Refused(422, "Pick one spend sheet. Read the other as a file.");
      if (spend) as = "file";
      else spend = entry;
    }
    return { name: entry.csv.name, folder: entry.csv.folder, sha256: entry.csv.sha256, size: entry.csv.bytes.length, as, rows: entry.seen.rows, looks_like: entry.seen.as };
  });
  return { sheets, log, spend };
}

/** Everything Inkfast read, for the review. Nothing is kept. The same reading runs again when the pilot is kept. */
function readEverything(db: DatabaseSync, body: Record<string, unknown>) {
  const { files, csvs, answers } = readRequest(db, body);
  const { sheets, log, spend } = sortCsvs(csvs);
  // The spreadsheets are files the pilot left behind too, and their fingerprints come from the server.
  const everyFile = withSheets(files, sheets);
  const read = readPilot({
    log: log && { name: log.csv.name, text: log.text },
    spend: spend && { name: spend.csv.name, text: spend.text },
    files: everyFile,
    kinds,
    answers,
  });
  return { sheets, files: everyFile, read, log, spend, answers, chosen: files.length + csvs.length };
}

function withSheets(files: BroughtFile[], sheets: ReturnType<typeof sortCsvs>["sheets"]): BroughtFile[] {
  const byKey = new Map(files.map((file) => [`${file.folder}/${file.name}`, file]));
  for (const sheet of sheets) {
    const group: FileGroup = sheet.as === "log" ? "log" : sheet.as === "spend" ? "spend" : (byKey.get(`${sheet.folder}/${sheet.name}`)?.group ?? "document");
    byKey.set(`${sheet.folder}/${sheet.name}`, { name: sheet.name, folder: sheet.folder, size: sheet.size, sha256: sheet.sha256, media_type: "text/csv", group });
  }
  return [...byKey.values()].map((file) => (file.group === "log" && !sheets.some((s) => s.as === "log" && s.name === file.name && s.folder === file.folder) ? { ...file, group: "document" as FileGroup } : file));
}

// ---- Rebuilding ----

const WHEN_IT_RAN: Gap = { missing: true, reason: "The pilot ran without a policy, so nobody set a tier." };
const NOT_SIGNED: Gap = { missing: true, reason: "No record of anyone signing this." };

const gapFor = (missing: Missing) => gap(missing);

/** One rebuilt receipt from one piece. Every part says where it came from, and blanks stay missing. */
function rebuiltDoc(piece: Piece, rescueId: string, at: string, team: string | undefined, kindHow: Rebuilt["kind"]): Stored {
  const madeWith: Tool[] | Gap = Array.isArray(piece.tools) ? piece.tools.map((tool) => ({ tool })) : gapFor(piece.tools);
  const sources: Source[] | Gap = Array.isArray(piece.sources)
    ? piece.sources.length
      ? piece.sources.map((source) => ({
          title: source.title,
          ...(source.url ? { url: source.url } : {}),
          ...(source.file ? { file: { sha256: source.file.sha256, size: source.file.size, name: source.file.name, ...(source.file.media_type ? { media_type: source.file.media_type } : {}) } } : {}),
          checked: false,
          private: true,
        }))
      : gapFor("blank")
    : gapFor(piece.sources);
  const cost: Cost | Gap =
    piece.cost === "log"
      ? { ...(piece.cents !== undefined ? { total_usd: piece.cents / 100 } : {}), ...(piece.hours !== undefined ? { hours: piece.hours } : {}), ...(piece.tokens !== undefined ? { tokens: piece.tokens } : {}), private: false }
      : piece.unread.cost
        ? { missing: true, reason: `The pilot log says \u201c${piece.unread.cost}\u201d here, which isn't a cost Inkfast can read.` }
        : gapFor(piece.cost);
  const outcome: Outcome | Gap = piece.outcome ? { summary: piece.outcome, private: false } : gapFor(originMissing(piece, "outcome"));
  let next: NextStep | Gap;
  if (piece.next && piece.next_owner) next = { action: piece.next, owner: piece.next_owner };
  else if (piece.next) next = { missing: true, reason: "The pilot log names a next step, but nobody to own it." };
  else next = gapFor(originMissing(piece, "next"));
  const checks: Gap = piece.checks ? { missing: true, reason: "Nothing was checked on this desk. The pilot log describes a check." } : gapFor(originMissing(piece, "checks"));

  const rebuilt: Rebuilt = {
    rescue: rescueId,
    from: "pilot_log",
    row: piece.line,
    dated: piece.date,
    origins: piece.origins,
    tier_when_it_ran: WHEN_IT_RAN,
    kind: kindHow,
    claims: {
      ...(piece.claims.tier ? { tier: piece.claims.tier } : {}),
      ...(piece.claims.status ? { status: piece.claims.status } : {}),
      ...(piece.claims.signed ? { signed: piece.claims.signed } : {}),
      ...(piece.approved_by ? { approved_by: piece.approved_by } : {}),
      ...(piece.checks ? { checks: piece.checks } : {}),
      ...(piece.sources_checked ? { sources_checked: piece.sources_checked } : {}),
      ...(piece.next && !piece.next_owner ? { next: piece.next } : {}),
    },
    files: piece.files.map((file) => ({ name: file.name, folder: file.folder, sha256: file.sha256, size: file.size, group: file.group })),
  };
  return {
    spec_version: "0.1",
    id: randomId("rb-"),
    // A piece of work is dated by the log. With no date in the log, it's dated when it was brought in, and says so.
    created_at: piece.date ? `${piece.date}T12:00:00Z` : at,
    provenance: "rebuilt",
    work: {
      title: piece.title,
      ...(piece.summary ? { summary: piece.summary } : {}),
      kind: piece.kind,
      ...(team ? { team } : {}),
      ...(piece.made_by ? { made_by: { name: piece.made_by } } : {}),
      ...(piece.link ? { output_url: piece.link } : {}),
      delivered_to: null,
    },
    made_with: madeWith,
    sources,
    risk_tier: WHEN_IT_RAN,
    checks,
    approved_by: NOT_SIGNED,
    cost,
    outcome,
    next,
    rebuilt,
  } as Stored;
}

const originMissing = (piece: Piece, key: string): Missing => {
  const origin = piece.origins[key];
  return typeof origin === "object" ? origin.missing : "blank";
};

/** The rescue's own facts, checked. Only the name and the lead are required, and the lead is one of your people. */
function readPilotFacts(db: DatabaseSync, body: Record<string, unknown>) {
  const pilot = (body.pilot ?? {}) as Record<string, unknown>;
  const people = listPeople(db);
  const errors: Record<string, string> = {};
  const name = text(pilot.name);
  if (!name) errors.name = "Say what the pilot was called.";
  else if (name.length > 120) errors.name = "Keep the name to 120 characters.";
  const purpose = text(pilot.purpose);
  if (purpose.length > 300) errors.purpose = "Keep this to one line, 300 characters at most.";
  const team = text(pilot.team);
  if (team.length > 80) errors.team = "Keep the team's name to 80 characters.";
  const lead = text(pilot.lead);
  if (!people.length) throw new Refused(422, "Add the people on your desk first, in Setup. The rescue's lead has to be one of them.");
  if (!people.some((person) => person.name === lead)) errors.lead = "Pick who is leading the rescue from your people.";
  let budget: number | undefined;
  if (pilot.budget !== undefined && pilot.budget !== null && pilot.budget !== "") {
    const value = typeof pilot.budget === "number" ? pilot.budget : Number(String(pilot.budget).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(value) || value < 0) errors.budget = "Enter the budget as a number of dollars, like 3000, or leave it blank.";
    else budget = Math.round(value * 100) / 100;
  }
  const by = text(body.by) || lead;
  if (!people.some((person) => person.name === by)) errors.by = "Pick who is bringing this in from your people.";
  if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);
  return { name, purpose, team, lead, budget, by };
}

/** Only your own desk takes a real pilot. Larkmoor is a sample, and its rescue stays hand-written. */
function refuseOnSample(dataset: string) {
  if (dataset !== "desk") throw new Refused(409, "Larkmoor is a sample. Bring a pilot in on your own desk.");
}

/** The review: the pilot's facts checked, and everything read from its files. Nothing is kept. */
export function reviewOnDesk(db: DatabaseSync, dataset: string, body: Record<string, unknown>) {
  refuseOnSample(dataset);
  const pilot = readPilotFacts(db, body);
  const { sheets, files, read } = readEverything(db, body);
  return { pilot, sheets, files, read };
}

const loadRescue = (db: DatabaseSync, id: string) => {
  const row = getRescue(db, id);
  if (!row) throw new Refused(404, "There's no rescue with that id.");
  if (row.state === "set_aside") throw new Refused(409, "This rescue was set aside, so it doesn't change any more.");
  // A signed go or no-go closes the rescue. Withdrawing that decision is what reopens it.
  if (decisionsFor(db, id).signed) throw new Refused(409, "This rescue ended with a signed go or no-go, so it doesn't change any more.");
  return row;
};

const saveRescue = (db: DatabaseSync, id: string, state: RescueState, doc: RescueRecord, version: number) => {
  if (!updateRescue(db, id, state, doc, version)) throw new Refused(409, "Someone else changed this rescue just now. Reload to see it.");
};

/** Keeps the rescue. The review's reading is done again here, from the bytes, with the person's answers. */
export function bringInPilot(db: DatabaseSync, dataset: string, body: Record<string, unknown>): RescueRecord {
  refuseOnSample(dataset);
  const facts = readPilotFacts(db, body);
  const review = readEverything(db, body);
  const { log, spend, answers } = review;
  const read: Read = review.read;
  if (!review.chosen) throw new Refused(422, "Choose what the pilot left behind first: its folder, its log, or its spend sheet.");
  if (read.refused) throw new Refused(422, read.refused);
  if (read.date_question && !answers.date_order) {
    throw new Refused(422, `Say which way your dates run: is ${read.date_question.example} ${read.date_question.mdy} or ${read.date_question.dmy}?`, { date_order: "Pick one." });
  }

  const at = nowOn(db);
  // Bringing a pilot in again updates its rescue in place. The start date and the week owners stay, and the
  // receipts rebuilt last time are kept as they were: they just stop being this rescue's receipts.
  const again = text(body.again);
  const old = again ? loadRescue(db, again) : undefined;
  const id = old ? old.doc.id : randomId("p-");
  const kindOf = (word: string | undefined): Rebuilt["kind"] => {
    if (!word) return { how: "not_said" };
    const row = read.log!.kinds.find((entry) => entry.word === word)!;
    if (row.chosen === NOT_SURE) return { word, how: "not_sure" };
    if (row.by_name === row.chosen) return { word, how: "by_name" };
    return { word, how: "matched", by: facts.by, at };
  };
  const docs = read.pieces.map((piece) => rebuiltDoc(piece, id, at, facts.team || undefined, kindOf(piece.word)));
  const record: RescueRecord = {
    id,
    created_at: old ? old.doc.created_at : at,
    brought_in_by: old ? old.doc.brought_in_by : facts.by,
    pilot: { name: facts.name, ...(facts.purpose ? { purpose: facts.purpose } : {}), ...(facts.team ? { team: facts.team } : {}), lead: facts.lead, ...(facts.budget !== undefined ? { budget_usd: facts.budget } : {}) },
    log: log ? { name: log.csv.name, sha256: log.csv.sha256, size: log.csv.bytes.length, rows: read.pieces.length } : null,
    spend: spend && read.spend ? { ...read.spend, sha256: spend.csv.sha256, size: spend.csv.bytes.length } : null,
    files: review.files,
    kinds: read.log?.kinds ?? [],
    date_order: answers.date_order ?? "mdy",
    unused: read.log?.mapping.unused ?? [],
    problems: read.problems,
    skipped: read.skipped,
    receipts: docs.map((doc) => doc.id),
    ...(old?.doc.started ? { started: old.doc.started } : {}),
    ...(old?.doc.owners ? { owners: old.doc.owners } : {}),
    ...(old ? { again: [...(old.doc.again ?? []), { at, by: facts.by, receipts: old.doc.receipts, log: old.doc.log?.sha256 ?? null }] } : {}),
  };

  inTransaction(db, () => {
    // The two spreadsheets are kept byte for byte, so anyone can see what the trail was built from.
    for (const sheet of [log, spend]) {
      if (sheet) putFile(db, { sha256: sheet.csv.sha256, name: sheet.csv.name, media_type: "text/csv", size: sheet.csv.bytes.length, bytes: sheet.csv.bytes }, at);
    }
    if (old) saveRescue(db, id, old.state, record, old.version);
    else insertRescue(db, record);
    for (const doc of docs) {
      insertReceipt(db, "open", doc);
      logEvent(db, { receipt_id: doc.id, at, actor: facts.by, type: "rebuilt", detail: { rescue: id, row: doc.rebuilt?.row ?? null } });
    }
    logEvent(db, { at, actor: facts.by, type: old ? "rescue_brought_in_again" : "rescue_brought_in", detail: { rescue: id, name: facts.name, pieces: docs.length, files: review.files.length, ...(old ? { replaced: old.doc.receipts.length } : {}) } });
  });
  return record;
}


// ---- After it's brought in: start it, give weeks to people, or set it aside ----

const onePerson = (db: DatabaseSync, name: unknown, field: string, what: string) => {
  const clean = text(name);
  if (!listPeople(db).some((person) => person.name === clean)) throw new Refused(422, `Pick ${what} from your people.`, { [field]: `Pick ${what} from your people.` });
  return clean;
};

/** Starts the rescue: week 1 starts today in the desk's time zone, the dates are fixed from it, and the lead owns every week. */
export function startRescue(db: DatabaseSync, dataset: string, id: string, body: Record<string, unknown>, timeZone: string): RescueRecord {
  refuseOnSample(dataset);
  const row = loadRescue(db, id);
  if (row.doc.started) throw new Refused(409, "This rescue has already started.");
  const by = onePerson(db, body.by, "by", "who is starting it");
  const at = nowOn(db);
  const doc: RescueRecord = { ...row.doc, started: { by, at, week1: todayIn(at, timeZone) }, owners: [1, 2, 3, 4].map(() => row.doc.pilot.lead) };
  inTransaction(db, () => {
    saveRescue(db, id, "started", doc, row.version);
    logEvent(db, { at, actor: by, type: "rescue_started", detail: { rescue: id, week1: doc.started!.week1, owner: row.doc.pilot.lead } });
  });
  return doc;
}

/** Gives one week to someone else on the desk. Every change is logged. */
export function setWeekOwner(db: DatabaseSync, dataset: string, id: string, body: Record<string, unknown>): RescueRecord {
  refuseOnSample(dataset);
  const row = loadRescue(db, id);
  if (!row.doc.started) throw new Refused(409, "Start the rescue first. Until then, the lead owns every week.");
  const week = Number(body.week);
  if (![1, 2, 3, 4].includes(week)) throw new Refused(422, "Pick week 1, 2, 3 or 4.");
  const owner = onePerson(db, body.owner, "owner", "who owns this week");
  const owners = [...(row.doc.owners ?? [1, 2, 3, 4].map(() => row.doc.pilot.lead))];
  const from = owners[week - 1];
  if (from === owner) return row.doc;
  owners[week - 1] = owner;
  const doc: RescueRecord = { ...row.doc, owners };
  const at = nowOn(db);
  inTransaction(db, () => {
    saveRescue(db, id, row.state, doc, row.version);
    // Nobody is asked who made this change, so the history names no one for it. It says who the week went from and to.
    logEvent(db, { at, type: "rescue_owner_changed", detail: { rescue: id, week, from, to: owner } });
  });
  return doc;
}

/** For an import that went wrong. Nothing is deleted: it leaves the list, and the history keeps it with the reason. */
export function setRescueAside(db: DatabaseSync, dataset: string, id: string, body: Record<string, unknown>): RescueRecord {
  refuseOnSample(dataset);
  const row = loadRescue(db, id);
  const reason = text(body.reason);
  const errors: Record<string, string> = {};
  if (!reason) errors.reason = "Say why it's being set aside.";
  else if (reason.length > 300) errors.reason = "Keep the reason to 300 characters.";
  const by = text(body.by);
  if (!listPeople(db).some((person) => person.name === by)) errors.by = "Pick who is setting it aside from your people.";
  if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);
  const at = nowOn(db);
  const doc: RescueRecord = { ...row.doc, set_aside: { reason, by, at } };
  inTransaction(db, () => {
    saveRescue(db, id, "set_aside", doc, row.version);
    logEvent(db, { at, actor: by, type: "rescue_set_aside", detail: { rescue: id, reason } });
  });
  return doc;
}
