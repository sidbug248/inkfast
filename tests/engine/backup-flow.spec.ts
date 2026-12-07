import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { listBackups, restoreDesk, backUpDesk } from "../../src/engine/backup.mjs";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { choosePolicy, createReceipt, readAll, readReceipt, recheckReceipt, stampReceipt, type Draft } from "../../src/engine/desk";
import { getReceipt, savePerson } from "../../src/engine/records";
import { isGap, type Cost } from "../../src/lib/types";

// Cleanup deletes only the folder built here, never a value read back from the environment.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `backup-flow-${process.pid}-${folder}`);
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
    kind: "financial_forecast",
    team: "Finance",
    made_by: { name: "Ana Ruiz" },
    made_with: [{ tool: "Claude" }],
    sources: [
      { title: "Ledger", url: "https://example.com/ledger", checked: true, checked_by: "Ana Ruiz", private: false },
      { title: "Board notes", checked: true, checked_by: "Sam Cole", private: true },
    ],
    checks: [{ name: "Totals tie out", result: "passed", by: "Ana Ruiz" }],
    cost: { total_usd: 12.5, private: true },
  }) as unknown as Draft;

const next = { action: "Share it", owner: "Ana Ruiz", by: "2026-12-01" };

test("stamp, back up, change things, restore: the receipt is back and its recheck still passes", async () => {
  const db = desk();
  const signed = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
  const before = signed.stamp!.digest;
  const { name } = await backUpDesk();

  // Change things, in every way that shouldn't survive the restore.
  const later = stampReceipt(db, createReceipt(db, draft("Made after the backup")).id, { approver: "Sam Cole", next });
  createReceipt(db, draft("Also made after"));
  choosePolicy(db, "strict");
  expect(readAll(db)).toHaveLength(3);

  await restoreDesk(name);

  const restored = readReceipt(db, signed.id)!;
  expect(restored.stamp!.digest).toBe(before);
  expect(recheckReceipt(db, signed.id)).toEqual({ ok: true, changed: [] });
  expect(readAll(db)).toHaveLength(1);
  expect(readReceipt(db, later.id)).toBeUndefined();
  expect((restored.risk_tier as { policy: string }).policy).toBe("standard");
});

test("made in the same second, a restore's safety copy still lists above the backup it came from", async () => {
  desk();
  const now = new Date("2030-01-01T00:00:00Z");
  const { name } = await backUpDesk(now);
  await new Promise((resolve) => setTimeout(resolve, 30));
  const { safetyCopy } = await restoreDesk(name, now);
  expect(listBackups().map((backup) => backup.name)).toEqual([safetyCopy, name]);
});

test("the recheck isn't passing for nothing: after a restore, a changed value still fails it", async () => {
  const db = desk();
  const signed = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
  const { name } = await backUpDesk();
  await restoreDesk(name);
  expect(recheckReceipt(db, signed.id)?.ok).toBe(true);

  const row = getReceipt(db, signed.id)!;
  const doc = { ...row.doc, cost: { ...(row.doc.cost as Cost), total_usd: 1 } };
  db.exec("DROP TRIGGER stamped_never_changes");
  db.prepare("UPDATE receipts SET doc = ? WHERE id = ?").run(JSON.stringify(doc), signed.id);

  const result = recheckReceipt(db, signed.id)!;
  expect(result.ok).toBe(false);
  expect(result.changed).toEqual(["cost"]);
  expect(isGap(readReceipt(db, signed.id)!.cost)).toBe(false);
});

test("a receipt signed before a backup rechecks clean even when private fields were hidden and more was stamped since", async () => {
  const db = desk();
  const first = stampReceipt(db, createReceipt(db, draft("First")).id, { approver: "Sam Cole", next });
  const { name } = await backUpDesk();
  stampReceipt(db, createReceipt(db, draft("Second")).id, { approver: "Sam Cole", next });
  const { safetyCopy } = await restoreDesk(name);
  expect(recheckReceipt(db, first.id)?.ok).toBe(true);
  // And undoing the restore brings the second one back, also clean.
  await restoreDesk(safetyCopy);
  const all = readAll(db);
  expect(all).toHaveLength(2);
  for (const receipt of all) expect(recheckReceipt(db, receipt.id)?.ok).toBe(true);
});

test.describe("the command", () => {
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [join("scripts", "backup.mjs"), ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, INKFAST_DATA_DIR: scratch },
    });

  test("backs up, lists and restores from the command line, in the same way", () => {
    const db = desk();
    const signed = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });

    const made = run();
    expect(made).toContain("Backed up your desk");
    const [{ name }] = listBackups();
    expect(run("--list")).toContain(name);

    createReceipt(db, draft("Made after the backup"));
    const restored = run("--restore", name);
    expect(restored).toContain(`Your desk is back as it was in ${name}`);
    expect(restored).toContain("-before-restore.db");

    // The connection this test already holds sees it, as a running server would.
    expect(readAll(db)).toHaveLength(1);
    expect(recheckReceipt(db, signed.id)).toEqual({ ok: true, changed: [] });
  });

  test("says what's wrong in plain words, and exits with an error", () => {
    desk();
    expect(() => run("--restore", "../desk.db")).toThrow(/isn't the name of a backup/);
    expect(() => run("--restore")).toThrow(/Say which backup/);
    expect(() => run("--nonsense")).toThrow(/Use no options/);
  });

  test("with no backups yet, it says how to make one", () => {
    desk();
    expect(run("--list")).toContain("No backups yet");
  });
});
