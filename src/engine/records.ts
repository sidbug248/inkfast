// All the SQL the engine runs, in one file, since node:sqlite is still young and may change.
import type { DatabaseSync } from "node:sqlite";
import type { Addendum, Receipt, RescueRecord, RescueState } from "@/lib/types";

/** A receipt as stored. Open work has no tier, status, signature or budget: policy works those out on read. */
export type Stored = Omit<Receipt, "status" | "risk_tier" | "approved_by" | "stamp" | "next" | "outcome"> &
  Partial<Pick<Receipt, "status" | "risk_tier" | "approved_by" | "stamp">> &
  Pick<Receipt, "next" | "outcome">;

export type StoredState = "open" | "stamped" | "withdrawn";
export type Row = { state: StoredState; doc: Stored; version: number };
export type PersonRow = { name: string; role: string | null; can_sign: boolean };
export type EventRow = { seq: number; receipt_id: string | null; at: string; actor: string | null; type: string; detail: unknown };
export type FileRow = { sha256: string; name: string | null; media_type: string | null; size: number; bytes: Uint8Array };

/** Runs in one transaction: all of it lands, or none of it. */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getSetting<T>(db: DatabaseSync, key: string): T | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function setSetting(db: DatabaseSync, key: string, value: unknown) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
}

/** The people who are here now: the only ones offered for new work, ownership or a signature. */
export function listPeople(db: DatabaseSync): PersonRow[] {
  const rows = db.prepare("SELECT name, role, can_sign FROM people WHERE left_at IS NULL ORDER BY position").all() as { name: string; role: string | null; can_sign: number }[];
  return rows.map((row) => ({ name: row.name, role: row.role, can_sign: row.can_sign === 1 }));
}

export type EveryPerson = PersonRow & { left_at: string | null };

/** Everyone who has ever been on the desk, including those marked as no longer here. */
export function listEveryone(db: DatabaseSync): EveryPerson[] {
  const rows = db.prepare("SELECT name, role, can_sign, left_at FROM people ORDER BY position").all() as { name: string; role: string | null; can_sign: number; left_at: string | null }[];
  return rows.map((row) => ({ name: row.name, role: row.role, can_sign: row.can_sign === 1, left_at: row.left_at }));
}

export function renamePerson(db: DatabaseSync, from: string, to: string, role: string | null) {
  db.prepare("UPDATE people SET name = ?, role = ? WHERE name = ?").run(to, role, from);
}

export function setPersonLeft(db: DatabaseSync, name: string, leftAt: string | null) {
  db.prepare("UPDATE people SET left_at = ? WHERE name = ?").run(leftAt, name);
}

/**
 * How many receipts, addenda and rescues hold this exact text. Used to ask whether anything on record names a
 * person. It reads the stored words themselves, so it can only count too many, never too few.
 */
export function countHolding(db: DatabaseSync, needle: string): { receipts: number; notes: number; rescues: number; total: number } {
  const count = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE instr(doc, ?) > 0`).get(needle) as { n: number }).n;
  const receipts = count("receipts");
  const notes = count("addenda");
  const rescues = count("rescues");
  return { receipts, notes, rescues, total: receipts + notes + rescues };
}

/** Every receipt whose stored words hold this exact text, with its state and version. */
export function receiptsHolding(db: DatabaseSync, needle: string): (Row & { id: string })[] {
  const rows = db.prepare("SELECT id, state, doc, version FROM receipts WHERE instr(doc, ?) > 0").all(needle) as { id: string; state: StoredState; doc: string; version: number }[];
  return rows.map((raw) => ({ id: raw.id, ...toRow(raw) }));
}

export function savePerson(db: DatabaseSync, person: PersonRow) {
  db.prepare(
    `INSERT INTO people (name, role, can_sign, position) VALUES (?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM people))
     ON CONFLICT (name) DO UPDATE SET role = excluded.role, can_sign = excluded.can_sign`,
  ).run(person.name, person.role, person.can_sign ? 1 : 0);
}

const toRow = (raw: { state: StoredState; doc: string; version: number }): Row => ({ state: raw.state, doc: JSON.parse(raw.doc) as Stored, version: raw.version });

export function listReceipts(db: DatabaseSync): Row[] {
  const rows = db.prepare("SELECT state, doc, version FROM receipts ORDER BY rowid").all() as { state: StoredState; doc: string; version: number }[];
  return rows.map(toRow);
}

export function getReceipt(db: DatabaseSync, id: string): Row | undefined {
  const row = db.prepare("SELECT state, doc, version FROM receipts WHERE id = ?").get(id) as { state: StoredState; doc: string; version: number } | undefined;
  return row ? toRow(row) : undefined;
}

export function insertReceipt(db: DatabaseSync, state: StoredState, doc: Stored) {
  db.prepare("INSERT INTO receipts (id, state, doc) VALUES (?, ?, ?)").run(doc.id, state, JSON.stringify(doc));
}

/** Saves only if nobody else changed it first. Returns false if they did. */
export function updateReceipt(db: DatabaseSync, id: string, state: StoredState, doc: Stored, expectedVersion: number): boolean {
  const result = db
    .prepare("UPDATE receipts SET state = ?, doc = ?, version = version + 1 WHERE id = ? AND version = ?")
    .run(state, JSON.stringify(doc), id, expectedVersion);
  return result.changes === 1;
}

export function getSalts(db: DatabaseSync, id: string): Record<string, string> {
  const rows = db.prepare("SELECT path, salt FROM stamp_salts WHERE receipt_id = ?").all(id) as { path: string; salt: string }[];
  return Object.fromEntries(rows.map((row) => [row.path, row.salt]));
}

export function putSalts(db: DatabaseSync, id: string, salts: Record<string, string>) {
  const insert = db.prepare("INSERT INTO stamp_salts (receipt_id, path, salt) VALUES (?, ?, ?)");
  for (const [path, salt] of Object.entries(salts)) insert.run(id, path, salt);
}

export function listAddenda(db: DatabaseSync, id: string): Addendum[] {
  const rows = db.prepare("SELECT doc FROM addenda WHERE receipt_id = ? ORDER BY position").all(id) as { doc: string }[];
  return rows.map((row) => JSON.parse(row.doc) as Addendum);
}

export function appendAddendum(db: DatabaseSync, id: string, position: number, addendum: Addendum) {
  db.prepare("INSERT INTO addenda (receipt_id, position, doc) VALUES (?, ?, ?)").run(id, position, JSON.stringify(addendum));
}

export function logEvent(db: DatabaseSync, event: { receipt_id?: string | null; at: string; actor?: string | null; type: string; detail?: unknown }) {
  db.prepare("INSERT INTO events (receipt_id, at, actor, type, detail) VALUES (?, ?, ?, ?, ?)").run(
    event.receipt_id ?? null,
    event.at,
    event.actor ?? null,
    event.type,
    event.detail === undefined ? null : JSON.stringify(event.detail),
  );
}

export function eventsFor(db: DatabaseSync, id: string): EventRow[] {
  const rows = db.prepare("SELECT seq, receipt_id, at, actor, type, detail FROM events WHERE receipt_id = ? ORDER BY seq").all(id) as (Omit<EventRow, "detail"> & { detail: string | null })[];
  return rows.map((row) => ({ ...row, detail: row.detail ? JSON.parse(row.detail) : null }));
}

/** Everything the desk has recorded, in the order it was recorded. The log is only ever read here, never changed. */
export function listEvents(db: DatabaseSync): EventRow[] {
  const rows = db.prepare("SELECT seq, receipt_id, at, actor, type, detail FROM events ORDER BY seq").all() as (Omit<EventRow, "detail"> & { detail: string | null })[];
  return rows.map((row) => ({ ...row, detail: row.detail ? JSON.parse(row.detail) : null }));
}

/** The last time anything happened to each receipt. Times are compared as instants, since offsets differ. */
export function lastActivity(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare("SELECT receipt_id, at FROM events WHERE receipt_id IS NOT NULL").all() as { receipt_id: string; at: string }[];
  const latest = new Map<string, string>();
  for (const { receipt_id: id, at } of rows) {
    const held = latest.get(id);
    if (!held || Date.parse(at) > Date.parse(held)) latest.set(id, at);
  }
  return latest;
}

export function putFile(db: DatabaseSync, file: FileRow, addedAt: string) {
  db.prepare("INSERT OR IGNORE INTO files (sha256, name, media_type, size, bytes, added_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    file.sha256,
    file.name,
    file.media_type,
    file.size,
    file.bytes,
    addedAt,
  );
}

export function getFile(db: DatabaseSync, sha256: string): FileRow | undefined {
  return db.prepare("SELECT sha256, name, media_type, size, bytes FROM files WHERE sha256 = ?").get(sha256) as FileRow | undefined;
}

export type RescueRow = { state: RescueState; doc: RescueRecord; version: number };

const toRescue = (raw: { state: RescueState; doc: string; version: number }): RescueRow => ({ state: raw.state, doc: JSON.parse(raw.doc) as RescueRecord, version: raw.version });

export function insertRescue(db: DatabaseSync, doc: RescueRecord) {
  db.prepare("INSERT INTO rescues (id, state, doc) VALUES (?, 'draft', ?)").run(doc.id, JSON.stringify(doc));
}

export function getRescue(db: DatabaseSync, id: string): RescueRow | undefined {
  const row = db.prepare("SELECT state, doc, version FROM rescues WHERE id = ?").get(id) as { state: RescueState; doc: string; version: number } | undefined;
  return row ? toRescue(row) : undefined;
}

export function listRescues(db: DatabaseSync): RescueRow[] {
  const rows = db.prepare("SELECT state, doc, version FROM rescues ORDER BY rowid").all() as { state: RescueState; doc: string; version: number }[];
  return rows.map(toRescue);
}

/** Saves only if nobody else changed it first. Returns false if they did. */
export function updateRescue(db: DatabaseSync, id: string, state: RescueState, doc: RescueRecord, expectedVersion: number): boolean {
  const result = db.prepare("UPDATE rescues SET state = ?, doc = ?, version = version + 1 WHERE id = ? AND version = ?").run(state, JSON.stringify(doc), id, expectedVersion);
  return result.changes === 1;
}

/** Empties a database down to nothing. Only the demo's rebuild calls this. */
export function dropEverything(db: DatabaseSync, tables: string[]) {
  for (const table of tables) db.exec(`DROP TABLE IF EXISTS ${table}`);
}
