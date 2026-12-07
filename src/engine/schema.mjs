// The database, in one place. Written so the rules hold even if a bug or a stray tool gets past the code.
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Says "this file belongs to Inkfast", so a restore can refuse anything else. Frozen: it is "RCPT", the project's original name, and every existing desk and backup carries it (tests/engine/frozen-protocol.spec.ts). */
export const APPLICATION_ID = 0x52435054;

export const MIGRATIONS = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK (json_valid(value)));

  CREATE TABLE people (
    name TEXT PRIMARY KEY CHECK (length(trim(name)) > 0),
    role TEXT,
    can_sign INTEGER NOT NULL DEFAULT 0 CHECK (can_sign IN (0, 1)),
    position INTEGER NOT NULL
  );

  CREATE TABLE receipts (
    id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN ('open', 'stamped', 'withdrawn')),
    doc TEXT NOT NULL CHECK (json_valid(doc)),
    version INTEGER NOT NULL DEFAULT 1,
    provenance TEXT GENERATED ALWAYS AS (json_extract(doc, '$.provenance')) STORED,
    kind TEXT GENERATED ALWAYS AS (json_extract(doc, '$.work.kind')) STORED,
    team TEXT GENERATED ALWAYS AS (json_extract(doc, '$.work.team')) STORED,
    created_at TEXT GENERATED ALWAYS AS (json_extract(doc, '$.created_at')) STORED,
    cost_usd REAL GENERATED ALWAYS AS (json_extract(doc, '$.cost.total_usd')) STORED,
    -- Open work holds no tier, status, signature or budget of its own. Policy works them out on every read.
    CHECK (
      state <> 'open' OR provenance = 'rebuilt' OR (
        json_type(doc, '$.risk_tier') IS NULL AND json_type(doc, '$.status') IS NULL AND
        json_type(doc, '$.stamp') IS NULL AND json_type(doc, '$.approved_by') IS NULL AND
        json_type(doc, '$.cost.budget_usd') IS NULL
      )
    ),
    CHECK (state <> 'stamped' OR json_type(doc, '$.stamp') = 'object')
  );
  CREATE INDEX receipts_state ON receipts (state);

  -- Signed is final. A change to a stamped receipt has to get past this first, and then past the recheck.
  CREATE TRIGGER stamped_never_changes BEFORE UPDATE ON receipts WHEN OLD.state = 'stamped'
    BEGIN SELECT RAISE(ABORT, 'A stamped receipt does not change.'); END;
  CREATE TRIGGER stamped_never_goes BEFORE DELETE ON receipts WHEN OLD.state = 'stamped'
    BEGIN SELECT RAISE(ABORT, 'A stamped receipt is not deleted.'); END;

  -- One salt per sealed field. The salts of hidden fields never leave the server.
  CREATE TABLE stamp_salts (
    receipt_id TEXT NOT NULL REFERENCES receipts (id),
    path TEXT NOT NULL,
    salt TEXT NOT NULL,
    PRIMARY KEY (receipt_id, path)
  );
  CREATE TRIGGER salts_never_change BEFORE UPDATE ON stamp_salts
    BEGIN SELECT RAISE(ABORT, 'A salt does not change.'); END;
  CREATE TRIGGER salts_never_go BEFORE DELETE ON stamp_salts
    BEGIN SELECT RAISE(ABORT, 'A salt is not deleted.'); END;

  -- Outcome or cost added after signing, each chained onto the seal.
  CREATE TABLE addenda (
    receipt_id TEXT NOT NULL REFERENCES receipts (id),
    position INTEGER NOT NULL,
    doc TEXT NOT NULL CHECK (json_valid(doc)),
    PRIMARY KEY (receipt_id, position)
  );
  CREATE TRIGGER addenda_never_change BEFORE UPDATE ON addenda
    BEGIN SELECT RAISE(ABORT, 'An addendum does not change.'); END;
  CREATE TRIGGER addenda_never_go BEFORE DELETE ON addenda
    BEGIN SELECT RAISE(ABORT, 'An addendum is not deleted.'); END;

  -- Everything that ever happened. Stall alerts read this.
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_id TEXT,
    at TEXT NOT NULL,
    actor TEXT,
    type TEXT NOT NULL,
    detail TEXT CHECK (detail IS NULL OR json_valid(detail))
  );
  CREATE INDEX events_receipt ON events (receipt_id, seq);
  CREATE TRIGGER events_never_change BEFORE UPDATE ON events
    BEGIN SELECT RAISE(ABORT, 'The history does not change.'); END;
  CREATE TRIGGER events_never_go BEFORE DELETE ON events
    BEGIN SELECT RAISE(ABORT, 'The history is not deleted.'); END;

  -- Pasted or dropped work. The bytes live in here, so one backup file holds everything.
  CREATE TABLE files (
    sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
    name TEXT,
    media_type TEXT,
    size INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    added_at TEXT NOT NULL
  );
  `,
  // 2: Pilot rescue. A rescue is kept, never deleted. A rebuilt receipt shows what a pilot left behind, so it
  // can never hold a tier, a status, a stamp, a signature or a budget, and it never changes once kept.
  `
  CREATE TABLE rescues (
    id TEXT PRIMARY KEY CHECK (id LIKE 'p-%'),
    state TEXT NOT NULL CHECK (state IN ('draft', 'started', 'set_aside')),
    doc TEXT NOT NULL CHECK (json_valid(doc)),
    version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TRIGGER rescues_never_go BEFORE DELETE ON rescues
    BEGIN SELECT RAISE(ABORT, 'A rescue is set aside, not deleted.'); END;
  CREATE TRIGGER set_aside_stays BEFORE UPDATE ON rescues WHEN OLD.state = 'set_aside'
    BEGIN SELECT RAISE(ABORT, 'A rescue that was set aside stays set aside.'); END;

  CREATE TRIGGER rebuilt_holds_no_verdict BEFORE INSERT ON receipts
    WHEN json_extract(NEW.doc, '$.provenance') = 'rebuilt' AND (
      NEW.state <> 'open'
      OR json_type(NEW.doc, '$.status') IS NOT NULL
      OR coalesce(json_type(NEW.doc, '$.stamp'), 'null') <> 'null'
      OR json_type(NEW.doc, '$.risk_tier.level') IS NOT NULL
      OR json_type(NEW.doc, '$.risk_tier.set_by') IS NOT NULL
      OR (json_type(NEW.doc, '$.risk_tier') IS NOT NULL AND json_type(NEW.doc, '$.risk_tier.missing') IS NOT 'true')
      OR json_type(NEW.doc, '$.approved_by.name') IS NOT NULL
      OR json_type(NEW.doc, '$.approved_by.at') IS NOT NULL
      OR json_type(NEW.doc, '$.cost.budget_usd') IS NOT NULL
      OR json_type(NEW.doc, '$.withdrawn') IS NOT NULL
    )
    BEGIN SELECT RAISE(ABORT, 'A rebuilt receipt holds no tier, status, stamp, signature or budget. Policy decides.'); END;
  CREATE TRIGGER rebuilt_never_changes BEFORE UPDATE ON receipts
    WHEN OLD.provenance = 'rebuilt' OR json_extract(NEW.doc, '$.provenance') = 'rebuilt'
    BEGIN SELECT RAISE(ABORT, 'A rebuilt receipt does not change.'); END;
  CREATE TRIGGER rebuilt_has_no_salts BEFORE INSERT ON stamp_salts
    WHEN (SELECT provenance FROM receipts WHERE id = NEW.receipt_id) = 'rebuilt'
    BEGIN SELECT RAISE(ABORT, 'A rebuilt receipt is never stamped.'); END;
  CREATE TRIGGER rebuilt_has_no_addenda BEFORE INSERT ON addenda
    WHEN (SELECT provenance FROM receipts WHERE id = NEW.receipt_id) = 'rebuilt'
    BEGIN SELECT RAISE(ABORT, 'Nothing is added to a rebuilt receipt after the fact.'); END;
  `,
  // 3: People. Someone who has left is marked with the day they left, never removed, so every receipt that
  // names them still reads true. A person is never deleted.
  `
  ALTER TABLE people ADD COLUMN left_at TEXT;
  CREATE TRIGGER people_never_go BEFORE DELETE ON people
    BEGIN SELECT RAISE(ABORT, 'A person is marked as no longer here, not deleted.'); END;
  `,
  // 4: AI agents that file drafts. An agent is switched off, never deleted, so every draft it filed still
  // names something on this desk.
  `
  CREATE TABLE agents (
    name TEXT PRIMARY KEY CHECK (length(trim(name)) > 0 AND length(name) <= 60),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    via TEXT NOT NULL CHECK (via IN ('mcp', 'inbox')),
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL
  );
  CREATE TRIGGER agents_never_go BEFORE DELETE ON agents
    BEGIN SELECT RAISE(ABORT, 'An agent is switched off, not deleted.'); END;
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/** @param {DatabaseSync} db */
export function migrate(db) {
  const { user_version: current } = /** @type {{ user_version: number }} */ (db.prepare("PRAGMA user_version").get());
  if (current > SCHEMA_VERSION) throw new Error("This data was written by a newer version of Inkfast. Update Inkfast first.");
  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec(`PRAGMA application_id = ${APPLICATION_ID}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

/**
 * Before a desk's file is changed to a newer layout, a whole copy of it goes into its backups folder, named so a
 * restore lists it. Larkmoor is rebuilt from the sample files, so it needs none. @param {DatabaseSync} db @param {string} path
 */
export function backUpBeforeMigrating(db, path) {
  const { user_version: current } = /** @type {{ user_version: number }} */ (db.prepare("PRAGMA user_version").get());
  if (current === 0 || current >= SCHEMA_VERSION || basename(path) === "demo.db") return null;
  const dir = join(dirname(path), "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace(/^(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
  const target = join(dir, `desk-${stamp}-before-migration.db`);
  if (existsSync(target)) return target;
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  return target;
}

/** Opens a database, creating it if needed, and tunes it to lose nothing. @param {string} path */
export function openDatabase(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = FULL");
  db.exec("PRAGMA foreign_keys = ON");
  backUpBeforeMigrating(db, path);
  migrate(db);
  return db;
}

/** Every table, for rebuilding the demo in one transaction. Never used on the real desk. */
export const ALL_TABLES = ["addenda", "stamp_salts", "events", "files", "rescues", "receipts", "people", "settings", "agents"];
