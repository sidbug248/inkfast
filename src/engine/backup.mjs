// A safe copy of the desk while it's running, and the way back. Uses SQLite's own backup, which reads a
// consistent moment in time even if someone saves while it runs. Copying the folder can't promise that.
//
// Only the real desk is backed up. Larkmoor can be rebuilt at any time.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { backupsDir, deskPath } from "./paths.mjs";
import { APPLICATION_ID, openDatabase, SCHEMA_VERSION } from "./schema.mjs";

export const KEEP = 10;

const NAME = /^desk-\d{4}-\d{2}-\d{2}T\d{6}Z(-\d+)?(-before-restore|-before-migration)?\.db$/;

/**
 * Newest first, by when each was really made. Names only go down to the second, and within one second
 * "Z-before-restore.db" sorts below "Z.db", which would put a restore's safety copy under the backup it came from.
 */
function ours() {
  return readdirSync(backupsDir())
    .filter((name) => NAME.test(name))
    .map((name) => ({ name, info: statSync(join(backupsDir(), name)) }))
    .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs || b.name.localeCompare(a.name));
}

const stampOf = (/** @type {Date} */ now) => now.toISOString().replace(/[:-]/g, "").replace(/^(\d{4})(\d{2})(\d{2})/, "$1-$2-$3").replace(/\.\d+Z$/, "Z");

/** A name that hasn't been used. @param {Date} now @param {string} suffix */
function freshName(now, suffix) {
  const base = `desk-${stampOf(now)}`;
  for (let n = 0; ; n += 1) {
    const name = `${base}${n ? `-${n}` : ""}${suffix}.db`;
    if (!existsSync(join(backupsDir(), name))) return name;
  }
}

/** @param {string} name @param {Date} now */
async function writeBackup(name, now) {
  const dir = backupsDir();
  mkdirSync(dir, { recursive: true });
  const partial = join(dir, `${name}.partial`);
  const finished = join(dir, name);
  const source = openDatabase(deskPath());
  try {
    // Written beside the real name, so a half-made file can never be mistaken for a backup.
    rmSync(partial, { force: true });
    await backup(source, partial);
  } finally {
    source.close();
  }
  // One self-contained file: no write-ahead log beside it, and proven whole before it gets its name.
  const copy = new DatabaseSync(partial);
  try {
    copy.exec("PRAGMA journal_mode = DELETE");
    const { integrity_check: result } = /** @type {{ integrity_check: string }} */ (copy.prepare("PRAGMA integrity_check").get());
    if (result !== "ok") throw new Error("The backup didn't come out whole, so it wasn't kept.");
  } finally {
    copy.close();
  }
  renameSync(partial, finished);
  return { name, at: now.toISOString(), size: statSync(finished).size };
}

/** Keeps the newest ones, and never touches a file it didn't make. @param {string[]} [keep] Names that must survive. */
function prune(keep = []) {
  for (const { name } of ours().slice(KEEP)) if (!keep.includes(name)) rmSync(join(backupsDir(), name), { force: true });
}

/** Backs up the desk and keeps the last 10. @param {Date} [now] */
export async function backUpDesk(now = new Date()) {
  const made = await writeBackup(freshName(now, ""), now);
  prune();
  return made;
}

/** The backups on hand, newest first. */
export function listBackups() {
  if (!existsSync(backupsDir())) return [];
  return ours().map(({ name, info }) => ({ name, size: info.size, at: info.mtime.toISOString(), beforeRestore: name.includes("-before-restore") }));
}

/**
 * Proves a backup is one of ours and whole, before it's allowed anywhere near the desk.
 * @param {string} name A file in the backups folder, by name only. Paths are refused.
 */
function checkedBackup(name) {
  if (!NAME.test(name)) throw new Error("That isn't the name of a backup.");
  const path = join(backupsDir(), name);
  if (!existsSync(path)) throw new Error("That backup isn't in the backups folder.");
  /** @type {DatabaseSync} */
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
  } catch {
    throw new Error("That backup can't be opened.");
  }
  try {
    const pragma = (/** @type {string} */ sql) => /** @type {Record<string, unknown>} */ (db.prepare(sql).get());
    if (pragma("PRAGMA application_id").application_id !== APPLICATION_ID) throw new Error("That file isn't an Inkfast backup.");
    if (/** @type {number} */ (pragma("PRAGMA user_version").user_version) > SCHEMA_VERSION) throw new Error("That backup came from a newer version of Inkfast.");
    if (pragma("PRAGMA integrity_check").integrity_check !== "ok") throw new Error("That backup is damaged.");
    const dataset = db.prepare("SELECT value FROM settings WHERE key = 'dataset'").get();
    if (dataset && JSON.parse(/** @type {string} */ (dataset.value)) !== "desk") throw new Error("That backup isn't of your desk.");
  } catch (error) {
    if (error instanceof Error && /^That /.test(error.message)) throw error;
    throw new Error("That file isn't an Inkfast backup.");
  } finally {
    db.close();
  }
  return path;
}

/**
 * Puts the desk back as it was in a backup. First takes one more backup of how it is right now, so a
 * restore can always be undone. Safe with the server running: other connections see the restored desk.
 * @param {string} name
 * @param {Date} [now]
 */
export async function restoreDesk(name, now = new Date()) {
  const path = checkedBackup(name);
  const safety = await writeBackup(freshName(now, "-before-restore"), now);
  const source = new DatabaseSync(path, { readOnly: true });
  try {
    await backup(source, deskPath());
  } finally {
    source.close();
  }
  const db = openDatabase(deskPath());
  try {
    db.prepare("INSERT INTO events (at, type, detail) VALUES (?, 'desk_restored', ?)").run(now.toISOString(), JSON.stringify({ from: name, safety_copy: safety.name }));
  } finally {
    db.close();
  }
  prune([name, safety.name]);
  return { restored: name, safetyCopy: safety.name };
}
