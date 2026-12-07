import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { agentPolicy, DRAFTS_PER_HOUR, fileAgentDraft, listAgents, setAgentEnabled } from "../../src/engine/agents";
import { listBackups } from "../../src/engine/backup.mjs";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { readReceipt, Refused } from "../../src/engine/desk";
import { savePerson } from "../../src/engine/records";
import { MIGRATIONS, SCHEMA_VERSION, openDatabase } from "../../src/engine/schema.mjs";
import { readAgentDraft } from "../../src/lib/agent-draft";

let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `agents-engine-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const draft = (n: number) => ({ title: `Note ${n}`, asked: "Write a note.", kind: "internal_briefing" });

test("one agent files at most 30 drafts an hour, and the next is refused by name", () => {
  const db = deskDb();
  savePerson(db, { name: "Ada Brennan", role: "Owner", can_sign: true });
  for (let n = 0; n < DRAFTS_PER_HOUR; n += 1) fileAgentDraft(db, "claude-code", "mcp", draft(n));
  let refused: Refused | null = null;
  try {
    fileAgentDraft(db, "claude-code", "mcp", draft(99));
  } catch (error) {
    refused = error as Refused;
  }
  expect(refused?.message).toBe("Claude Code has filed 30 drafts in the last hour, the most Inkfast takes. Nothing was filed. Try again later.");
  // Another agent has its own count.
  expect(fileAgentDraft(db, "claude-ai", "mcp", draft(1)).title).toBe("Note 1");
  expect(listAgents(db).map((agent) => [agent.name, agent.drafts])).toEqual([["Claude Code", 30], ["Claude desktop", 1]]);
  setAgentEnabled(db, { name: "Claude desktop", enabled: false });
  expect(() => fileAgentDraft(db, "claude-ai", "mcp", draft(2))).toThrow("switched off in Setup");
  // Switched off, never deleted.
  expect(() => db.prepare("DELETE FROM agents").run()).toThrow("An agent is switched off, not deleted.");
});

test("an agent can name a source file on this computer, which is fingerprinted when a person signs", () => {
  const db = deskDb();
  savePerson(db, { name: "Ada Brennan", role: "Owner", can_sign: true });
  const filed = fileAgentDraft(db, "claude-code", "mcp", { ...draft(1), sources: [{ title: "Sales", path: "C:/Finance/sales.csv" }] });
  expect(readReceipt(db, filed.id)?.sources).toEqual([{ title: "Sales", local: { path: "C:/Finance/sales.csv" }, checked: false, private: false }]);
  expect(readAgentDraft({ ...draft(2), sources: [{ title: "x", path: "not a path" }] }).ok).toBe(false);
});

test("an empty desk takes no drafts: there's nobody to sign them", () => {
  expect(() => fileAgentDraft(deskDb(), "claude-code", "mcp", draft(1))).toThrow("This desk has nobody on it yet");
});

test("the draft reader names every problem and keeps nothing it doesn't know", () => {
  const bad = readAgentDraft({ title: "", asked: "x".repeat(2001), extra: 1, cost: { total_usd: -1, tokens: 1.5 }, checks: [{ name: "a", result: "maybe" }], work_text: "bell\u0007" });
  expect(bad.ok).toBe(false);
  expect(!bad.ok && bad.problems).toEqual([
    "extra isn't part of a draft. Leave it out.",
    "title can't be blank.",
    "asked is longer than 2000 characters.",
    "work_text holds control characters.",
    "checks[0].result must be passed, failed, not_run or not_applicable.",
    "cost.total_usd must be a number from 0 to 1000000.",
    "cost.tokens must be a number from 0 to 1000000000000, whole.",
  ]);
});

test("before a desk's file moves to a newer layout, a whole copy goes into its backups", () => {
  mkdirSync(scratch, { recursive: true });
  const path = join(scratch, "desk.db");
  // A desk as the last version left it: three migrations in.
  const old = new DatabaseSync(path);
  for (let version = 0; version < SCHEMA_VERSION - 1; version += 1) old.exec(MIGRATIONS[version]);
  old.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
  old.exec("INSERT INTO settings (key, value) VALUES ('dataset', '\"desk\"')");
  old.close();
  const db = openDatabase(path);
  expect((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
  db.close();
  const kept = readdirSync(join(scratch, "backups"));
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatch(/^desk-\d{4}-\d{2}-\d{2}T\d{6}Z-before-migration\.db$/);
  expect(listBackups().map((backup: { name: string }) => backup.name)).toEqual(kept);
  const copy = new DatabaseSync(join(scratch, "backups", kept[0]));
  expect((copy.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION - 1);
  copy.close();
  // A brand-new desk has nothing to back up.
  rmSync(join(scratch, "backups"), { recursive: true });
  openDatabase(join(scratch, "fresh.db")).close();
  expect(existsSync(join(scratch, "backups"))).toBe(false);
});

test("an agent's stated risk can raise a draft's tier, never lower it below what policy sets", () => {
  const db = deskDb();
  savePerson(db, { name: "Ada Brennan", role: "Owner", can_sign: true });
  // Standard says internal briefings are low. The agent says high: the tier rises, and says who raised it.
  const up = fileAgentDraft(db, "claude-code", "mcp", { ...draft(1), suggested_risk: "high" });
  expect(up.risk).toBe("high");
  const raised = readReceipt(db, up.id)!.risk_tier;
  expect(raised).toMatchObject({ level: "high", set_by: "policy", policy: "standard", raised_by: "Claude Code" });
  expect((raised as { rule: string }).rule).toBe("Internal briefings are low risk. Claude Code, the AI agent that filed it, said it's high risk, so it's treated as high. An agent can raise a tier, never lower it.");
  // Pricing changes are high. The agent says low: nothing changes, and nothing records it as raised.
  const down = fileAgentDraft(db, "claude-code", "mcp", { ...draft(2), kind: "pricing_change", suggested_risk: "low" });
  expect(down.risk).toBe("high");
  const kept = readReceipt(db, down.id)!.risk_tier as { level: string; raised_by?: string; rule: string };
  expect(kept.level).toBe("high");
  expect(kept.raised_by).toBeUndefined();
  expect(kept.rule).toBe("Pricing changes are high risk.");
  // The same level as policy changes nothing either.
  expect(readReceipt(db, fileAgentDraft(db, "claude-code", "mcp", { ...draft(3), suggested_risk: "low" }).id)!.risk_tier).not.toHaveProperty("raised_by");
});

test("read_policy lists the Test kind, and tells an agent to use it when asked to file a test", () => {
  const db = deskDb();
  savePerson(db, { name: "Ada Brennan", role: "Owner", can_sign: true });
  const policy = agentPolicy(db, "claude-code");
  expect(policy.kinds).toContainEqual({ id: "test", name: "Test", risk: "low" });
  expect(policy.rules).toContain('When someone asks you to file a test, or to check the connection, use kind "test". A test receipt is labelled Test, kept out of real records, and never passes for a real approval.');
  const filed = fileAgentDraft(db, "claude-code", "mcp", { title: "Connection check", asked: "File a test receipt.", kind: "test" });
  expect(filed.risk).toBe("low");
  expect(readReceipt(db, filed.id)!.work.kind).toBe("test");
});
