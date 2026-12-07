import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import { backUpDesk, KEEP, listBackups, restoreDesk } from "../../src/engine/backup.mjs";
import { closeAll, demoDb, deskDb, resetDemo } from "../../src/engine/datasets";
import { backupsDir, dataDir, demoPath, deskPath } from "../../src/engine/paths.mjs";
import { getReceipt, getSalts, getSetting, inTransaction, insertReceipt, lastActivity, listPeople, listReceipts, logEvent, type Stored } from "../../src/engine/records";
import { recheck } from "../../src/lib/sealing.mjs";
import type { Receipt } from "../../src/lib/types";

const SAMPLE = JSON.parse(readFileSync("data/receipts.json", "utf8")) as Receipt[];

// Each test gets its own data folder under test-results. Cleanup deletes only the folder built right here,
// never whatever the environment variable happens to say, since a test below points that at other places.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `store-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const draft = (id: string): Stored => {
  const { status: _s, risk_tier: _t, approved_by: _a, stamp: _p, ...rest } = structuredClone(SAMPLE.find((r) => r.id === "r-1039")!);
  return { ...rest, id };
};

const hashFile = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("the data folder refuses to live outside the project", () => {
  // Only asks where the folder would be. Nothing is opened, written or deleted at these places.
  for (const elsewhere of ["../somewhere-else", resolve(process.cwd(), "..", "somewhere-else"), "."]) {
    process.env.INKFAST_DATA_DIR = elsewhere;
    expect(() => dataDir()).toThrow(/inside the project folder/);
  }
  process.env.INKFAST_DATA_DIR = scratch;
});

test("Larkmoor loads every receipt, with no tier or status stored on open work", () => {
  const rows = listReceipts(demoDb());
  expect(rows).toHaveLength(17);
  expect(rows.filter((r) => r.state === "stamped")).toHaveLength(8);
  const open = rows.filter((r) => r.state === "open" && r.doc.provenance === "live");
  expect(open).toHaveLength(4);
  for (const { doc } of open) {
    expect(doc.risk_tier).toBeUndefined();
    expect(doc.status).toBeUndefined();
    expect(doc.approved_by).toBeUndefined();
    expect((doc.cost as { budget_usd?: number }).budget_usd).toBeUndefined();
  }
});

test("every signed Larkmoor receipt rechecks clean from what's in the database", () => {
  const db = demoDb();
  for (const row of listReceipts(db).filter((r) => r.state === "stamped")) {
    expect(recheck(row.doc, getSalts(db, row.doc.id))).toEqual({ ok: true, changed: [] });
  }
});

test("the database itself refuses a tier, status or budget on open work", () => {
  const db = deskDb();
  const bad = (change: (doc: Record<string, unknown>) => void) => {
    const doc = draft("r-bad") as unknown as Record<string, unknown>;
    change(doc);
    return () => insertReceipt(db, "open", doc as unknown as Stored);
  };
  expect(bad((d) => (d.risk_tier = { level: "low", set_by: "policy", policy: "x", rule: "x" }))).toThrow();
  expect(bad((d) => (d.status = "stamped"))).toThrow();
  expect(bad((d) => (d.approved_by = { name: "x", at: "x" }))).toThrow();
  expect(bad((d) => ((d.cost as Record<string, unknown>).budget_usd = 1e9))).toThrow();
  expect(listReceipts(db)).toHaveLength(0);
  insertReceipt(db, "open", draft("r-good"));
  expect(listReceipts(db)).toHaveLength(1);
});

test("a stamped receipt can't be changed or deleted, nor its salts, nor the history", () => {
  const db = demoDb();
  expect(() => db.prepare("UPDATE receipts SET doc = doc WHERE id = 'r-1038'").run()).toThrow(/does not change/);
  expect(() => db.prepare("DELETE FROM receipts WHERE id = 'r-1038'").run()).toThrow(/not deleted/);
  expect(() => db.prepare("UPDATE stamp_salts SET salt = 'x' WHERE receipt_id = 'r-1038'").run()).toThrow(/does not change/);
  expect(() => db.prepare("DELETE FROM stamp_salts WHERE receipt_id = 'r-1038'").run()).toThrow(/not deleted/);
  expect(() => db.prepare("UPDATE events SET type = 'x'").run()).toThrow(/does not change/);
  expect(() => db.prepare("DELETE FROM events").run()).toThrow(/not deleted/);
});

test("a failed transaction leaves nothing behind", () => {
  const db = deskDb();
  expect(() =>
    inTransaction(db, () => {
      insertReceipt(db, "open", draft("r-one"));
      throw new Error("stop");
    }),
  ).toThrow("stop");
  expect(getReceipt(db, "r-one")).toBeUndefined();
});

test("data survives closing and opening again", () => {
  const db = deskDb();
  insertReceipt(db, "open", draft("r-kept"));
  closeAll();
  expect(getReceipt(deskDb(), "r-kept")?.doc.work.title).toBe("Holiday demand forecast");
});

test("activity is the latest event as an instant, even when time zone offsets differ", () => {
  const db = deskDb();
  logEvent(db, { receipt_id: "r-1", at: "2026-11-02T23:30:00-05:00", type: "made" }); // 04:30 UTC on the 3rd.
  logEvent(db, { receipt_id: "r-1", at: "2026-11-03T02:00:00Z", type: "edited" });
  expect(lastActivity(db).get("r-1")).toBe("2026-11-02T23:30:00-05:00");
});

test("resetting Larkmoor undoes changes and leaves the real desk's file untouched, to the byte", () => {
  const desk = deskDb();
  insertReceipt(desk, "open", draft("r-real"));
  desk.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const before = hashFile(deskPath());

  const db = demoDb();
  insertReceipt(db, "open", draft("r-extra"));
  expect(listReceipts(db)).toHaveLength(18);
  resetDemo();
  expect(listReceipts(db)).toHaveLength(17);
  expect(listPeople(db)).toHaveLength(7);
  expect(() => db.prepare("DELETE FROM events").run()).toThrow(/not deleted/);

  expect(hashFile(deskPath())).toBe(before);
  expect(getReceipt(deskDb(), "r-real")).toBeDefined();
});

test("the real desk and Larkmoor don't share a file, and the desk starts empty", () => {
  deskDb();
  demoDb();
  expect(deskPath()).not.toBe(demoPath());
  expect(existsSync(deskPath())).toBe(true);
  expect(existsSync(demoPath())).toBe(true);
  expect(listReceipts(deskDb())).toHaveLength(0);
  expect(getSetting(deskDb(), "dataset")).toBe("desk");
  expect(getSetting(demoDb(), "dataset")).toBe("demo");
});

test.describe("backups", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 8, 12, minute));

  test("a backup is one dated file, complete, with nothing beside it", async () => {
    insertReceipt(deskDb(), "open", draft("r-a"));
    const made = await backUpDesk(at(1));
    expect(made.name).toBe("desk-2026-11-08T120100Z.db");
    expect(readdirSync(backupsDir())).toEqual([made.name]);
    const copy = new DatabaseSync(join(backupsDir(), made.name), { readOnly: true });
    expect((copy.prepare("SELECT count(*) AS n FROM receipts").get() as { n: number }).n).toBe(1);
    copy.close();
  });

  test("a backup holds a consistent moment even while saves are landing", async () => {
    const db = deskDb();
    const writing = setInterval(() => insertReceipt(db, "open", draft(`r-${Math.random().toString(36).slice(2, 10)}`)), 1);
    const made = await backUpDesk(at(2));
    clearInterval(writing);
    const copy = new DatabaseSync(join(backupsDir(), made.name), { readOnly: true });
    expect((copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check).toBe("ok");
    copy.close();
  });

  test(`only the last ${KEEP} are kept, and files it didn't make are left alone`, async () => {
    deskDb();
    mkdirSync(backupsDir(), { recursive: true });
    writeFileSync(join(backupsDir(), "my-notes.txt"), "mine");
    for (let i = 0; i < KEEP + 3; i += 1) await backUpDesk(at(i));
    const backups = listBackups();
    expect(backups).toHaveLength(KEEP);
    expect(backups[0].name).toBe("desk-2026-11-08T121200Z.db");
    expect(backups.at(-1)!.name).toBe("desk-2026-11-08T120300Z.db");
    expect(existsSync(join(backupsDir(), "my-notes.txt"))).toBe(true);
  });

  test("two backups in the same second don't overwrite each other", async () => {
    deskDb();
    const a = await backUpDesk(at(5));
    const b = await backUpDesk(at(5));
    expect(a.name).not.toBe(b.name);
    expect(listBackups()).toHaveLength(2);
  });

  test("restoring brings back what was there, and takes a copy of now first", async () => {
    const db = deskDb();
    insertReceipt(db, "open", draft("r-before"));
    const { name } = await backUpDesk(at(1));
    insertReceipt(db, "open", draft("r-after"));

    const result = await restoreDesk(name, at(2));

    // The connection that was already open sees the restored desk, so a running server does too.
    expect(getReceipt(db, "r-before")).toBeDefined();
    expect(getReceipt(db, "r-after")).toBeUndefined();

    expect(result.safetyCopy).toBe("desk-2026-11-08T120200Z-before-restore.db");
    const safety = new DatabaseSync(join(backupsDir(), result.safetyCopy), { readOnly: true });
    expect((safety.prepare("SELECT count(*) AS n FROM receipts WHERE id = 'r-after'").get() as { n: number }).n).toBe(1);
    safety.close();

    const logged = db.prepare("SELECT detail FROM events WHERE type = 'desk_restored'").get() as { detail: string };
    expect(JSON.parse(logged.detail).from).toBe(name);
  });

  test("a restore can be undone with the copy it made", async () => {
    const db = deskDb();
    insertReceipt(db, "open", draft("r-before"));
    const { name } = await backUpDesk(at(1));
    insertReceipt(db, "open", draft("r-after"));
    const { safetyCopy } = await restoreDesk(name, at(2));
    expect(getReceipt(db, "r-after")).toBeUndefined();
    await restoreDesk(safetyCopy, at(3));
    expect(getReceipt(db, "r-after")).toBeDefined();
  });

  test("restoring the oldest of a full set doesn't prune it away mid-restore", async () => {
    const db = deskDb();
    insertReceipt(db, "open", draft("r-oldest"));
    const oldest = await backUpDesk(at(0));
    db.prepare("DELETE FROM receipts WHERE id = 'r-oldest'").run();
    for (let i = 1; i < KEEP; i += 1) await backUpDesk(at(i));
    await restoreDesk(oldest.name, at(30));
    expect(getReceipt(db, "r-oldest")).toBeDefined();
    expect(listBackups().some((b) => b.name === oldest.name)).toBe(true);
  });

  test("a restore refuses a path, a stranger's file, a damaged file and the demo", async () => {
    deskDb();
    await backUpDesk(at(1));
    await expect(restoreDesk("../../desk.db")).rejects.toThrow("isn't the name of a backup");
    await expect(restoreDesk("..\\desk.db")).rejects.toThrow("isn't the name of a backup");
    await expect(restoreDesk("desk-2026-01-01T000000Z.db")).rejects.toThrow("isn't in the backups folder");

    writeFileSync(join(backupsDir(), "desk-2026-02-02T000000Z.db"), "not a database at all, just some words");
    await expect(restoreDesk("desk-2026-02-02T000000Z.db")).rejects.toThrow(/isn't an Inkfast backup|can't be opened/);

    const stranger = new DatabaseSync(join(backupsDir(), "desk-2026-03-03T000000Z.db"));
    stranger.exec("CREATE TABLE t (a); INSERT INTO t VALUES (1)");
    stranger.close();
    await expect(restoreDesk("desk-2026-03-03T000000Z.db")).rejects.toThrow("isn't an Inkfast backup");

    demoDb();
    closeAll();
    writeFileSync(join(backupsDir(), "desk-2026-04-04T000000Z.db"), readFileSync(demoPath()));
    deskDb();
    await expect(restoreDesk("desk-2026-04-04T000000Z.db")).rejects.toThrow("isn't of your desk");

    expect(listBackups().filter((b) => b.beforeRestore)).toHaveLength(0);
  });
});
