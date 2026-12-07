// The two desks: your real one and Larkmoor. They're separate files, so nothing done to the sample can
// reach real work, and the demo's reset has no way to name the real desk's file.
import type { DatabaseSync } from "node:sqlite";
import { demoPath, deskPath } from "./paths.mjs";
import { dropEverything, getSetting, inTransaction, setSetting } from "./records";
import { ALL_TABLES, migrate, openDatabase } from "./schema.mjs";
import { seedLarkmoor } from "./seed";

export type Dataset = "desk" | "demo";

// Kept on globalThis because a built server can load this module more than once.
const store = globalThis as unknown as { __receiptsDatabases?: Map<string, DatabaseSync> };
const open = () => (store.__receiptsDatabases ??= new Map());

function connection(path: string): DatabaseSync {
  const cached = open().get(path);
  if (cached) return cached;
  const db = openDatabase(path);
  open().set(path, db);
  return db;
}

/** Your real desk. Created empty the first time it's needed. */
export function deskDb(): DatabaseSync {
  const db = connection(deskPath());
  if (!getSetting(db, "dataset")) {
    inTransaction(db, () => {
      setSetting(db, "dataset", "desk");
      setSetting(db, "active_policy", "standard");
    });
  }
  return db;
}

/** Larkmoor. Loaded the first time it's needed. */
export function demoDb(): DatabaseSync {
  const db = connection(demoPath());
  if (!getSetting(db, "dataset")) seedLarkmoor(db);
  return db;
}

export const databaseFor = (dataset: Dataset) => (dataset === "desk" ? deskDb() : demoDb());

/** Puts Larkmoor back exactly as it started. Takes no path: the real desk can't be named here. */
export function resetDemo() {
  const db = demoDb();
  inTransaction(db, () => {
    // Bumping the version back makes the migration below rebuild every table, triggers and all.
    dropEverything(db, ALL_TABLES);
    db.exec("PRAGMA user_version = 0");
  });
  migrate(db);
  seedLarkmoor(db);
}

/** Closes every connection. For tests and for a clean shutdown. */
export function closeAll() {
  for (const db of open().values()) db.close();
  open().clear();
}
