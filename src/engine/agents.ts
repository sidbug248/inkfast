// AI agents on this computer filing draft receipts, through the local MCP server or the drop folder. An agent
// can file a draft, add to a draft it filed while nobody has signed it, ask how its drafts stand, and read the
// policy. It can't sign, approve, withdraw, or change signed work: those paths aren't here, and the engine
// refuses them anyway. Runs only on the server.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { readAgentAddition, readAgentDraft, agentName, type AgentAccountInput, type AgentDraft, type AgentEvidence } from "@/lib/agent-draft";
import { DECISION_KIND, kinds } from "@/lib/policies";
import { NOT_SURE } from "@/lib/policy";
import { isGap, type Check, type Cost, type Evidence, type Receipt, type Source } from "@/lib/types";
import { activePreset, createReceipt, editReceipt, nowOn, readReceipt, Refused, storeFile } from "./desk";
import { getReceipt as readRow, updateReceipt } from "./records";
import { dataDir } from "./paths.mjs";
import { getReceipt, inTransaction, listPeople, logEvent } from "./records";

export type Via = "mcp" | "inbox";
export type AgentRow = { name: string; enabled: boolean; via: Via; first_seen: string; last_seen: string; drafts: number };

/** At most this many drafts an hour from one agent, and this many calls of any kind. */
export const DRAFTS_PER_HOUR = 30;
export const CALLS_PER_HOUR = 300;
/** The largest request or drop-folder file read, in bytes. */
export const MAX_BYTES = 256 * 1024;
/** Drop-folder files read in one pass, so a flood can't stall the desk. */
const FILES_PER_PASS = 20;

// ---- Who's allowed in ----

/**
 * The desk's secret for agents on this computer. It lives in the desk's data folder, which git ignores, so a web
 * page can't know it and only something already on this computer can read it. Made the first time it's needed.
 */
export function agentToken(): string {
  const path = join(dataDir(), "agent-token");
  if (existsSync(path)) return readFileSync(path, "utf8").trim();
  mkdirSync(dataDir(), { recursive: true });
  const token = randomBytes(32).toString("hex");
  writeFileSync(path, `${token}\n`, { flag: "wx" });
  return token;
}

export function tokenMatches(given: string | null | undefined): boolean {
  // Made on the first ask, so the MCP server can read it and ask again.
  const want = Buffer.from(agentToken());
  if (!given) return false;
  const got = Buffer.from(given.trim());
  return got.length === want.length && timingSafeEqual(got, want);
}

// One count per server, however many routes ask. Calls are counted in memory; drafts are counted from the log.
const counter = globalThis as typeof globalThis & { __receiptsAgentCalls?: Map<string, number[]> };

/** Counts one call. Throws a plain refusal when an agent has made too many this hour. */
export function countCall(name: string, now = Date.now()) {
  const calls = (counter.__receiptsAgentCalls ??= new Map());
  const recent = (calls.get(name) ?? []).filter((at: number) => now - at < 3600000);
  if (recent.length >= CALLS_PER_HOUR) throw new Refused(409, `${name} has made ${CALLS_PER_HOUR} calls in the last hour, the most Inkfast takes. Try again later.`);
  recent.push(now);
  calls.set(name, recent);
}

const toRow = (raw: { name: string; enabled: number; via: Via; first_seen: string; last_seen: string; drafts: number }): AgentRow => ({ ...raw, enabled: raw.enabled === 1 });

export function listAgents(db: DatabaseSync): AgentRow[] {
  const rows = db
    .prepare(
      `SELECT a.name, a.enabled, a.via, a.first_seen, a.last_seen,
        (SELECT count(*) FROM events e WHERE e.type = 'made' AND json_extract(e.detail, '$.agent') = a.name) AS drafts
       FROM agents a ORDER BY a.first_seen`,
    )
    .all() as { name: string; enabled: number; via: Via; first_seen: string; last_seen: string; drafts: number }[];
  return rows.map(toRow);
}

/** Notes an agent's visit. A new agent is on until someone switches it off in Setup. */
function seeAgent(db: DatabaseSync, name: string, via: Via): AgentRow {
  const at = nowOn(db);
  const known = db.prepare("SELECT name FROM agents WHERE name = ?").get(name);
  if (!known) {
    inTransaction(db, () => {
      db.prepare("INSERT INTO agents (name, enabled, via, first_seen, last_seen) VALUES (?, 1, ?, ?, ?)").run(name, via, at, at);
      logEvent(db, { at, actor: name, type: "agent_connected", detail: { agent: name, via } });
    });
  } else db.prepare("UPDATE agents SET last_seen = ?, via = ? WHERE name = ?").run(at, via, name);
  return listAgents(db).find((agent) => agent.name === name)!;
}

/** Switches an agent on or off, from Setup. Nothing it filed changes either way. */
export function setAgentEnabled(db: DatabaseSync, input: unknown) {
  const { name, enabled } = (input ?? {}) as { name?: unknown; enabled?: unknown };
  if (typeof name !== "string" || typeof enabled !== "boolean") throw new Refused(422, "Say which agent, and on or off.");
  const known = listAgents(db).find((agent) => agent.name === name);
  if (!known) throw new Refused(404, "That agent hasn't connected to this desk.");
  if (known.enabled === enabled) return;
  inTransaction(db, () => {
    db.prepare("UPDATE agents SET enabled = ? WHERE name = ?").run(enabled ? 1 : 0, name);
    logEvent(db, { at: nowOn(db), type: enabled ? "agent_on" : "agent_off", detail: { agent: name } });
  });
}

/** The agent, seen and allowed in, or a plain refusal. */
function admit(db: DatabaseSync, rawName: unknown, via: Via): string {
  const name = agentName(rawName);
  if (!name) throw new Refused(422, "Say which agent this is.");
  const agent = seeAgent(db, name, via);
  if (!agent.enabled) throw new Refused(403, `${name} is switched off in Setup, so this desk isn't taking anything from it.`);
  return name;
}

// ---- Filing ----

const draftsThisHour = (db: DatabaseSync, name: string, now: string) =>
  (
    db
      .prepare("SELECT count(*) AS n FROM events WHERE type = 'made' AND json_extract(detail, '$.agent') = ? AND julianday(?) - julianday(at) < 1.0 / 24")
      .get(name, now) as { n: number }
  ).n;

/** Who owns fixing an agent's draft when something stops it being signed: whoever asked, or a named approver. */
function fixOwner(db: DatabaseSync, askedBy: string | undefined): string {
  const people = listPeople(db);
  if (!people.length) throw new Refused(409, "This desk has nobody on it yet, so there's nobody to file a draft for. Someone sets it up first.");
  return people.find((person) => person.name === askedBy)?.name ?? people.find((person) => person.can_sign)?.name ?? people[0].name;
}

/** Evidence an agent sends with a check: its text is kept on the desk as a file, a link as it is. Both stay private: only a person can show evidence on a verify link. */
function evidenceFrom(db: DatabaseSync, agent: string, evidence: AgentEvidence): Evidence {
  const at = nowOn(db);
  if (evidence.text !== undefined) {
    const kept = storeFile(db, { name: evidence.name ?? "evidence.txt", media_type: "text/plain", base64: Buffer.from(evidence.text, "utf8").toString("base64") });
    return { name: kept.name ?? "evidence.txt", sha256: kept.sha256, size: kept.size, by: agent, at, private: true };
  }
  return { url: evidence.url!, ...(evidence.name ? { name: evidence.name } : {}), by: agent, at, private: true };
}

const accountFrom = (draft: AgentAccountInput) =>
  draft.given?.length || draft.inferred?.length || draft.changed?.length ? { given: draft.given ?? [], inferred: draft.inferred ?? [], changed: draft.changed ?? [] } : undefined;

function draftInput(db: DatabaseSync, name: string, draft: AgentDraft) {
  if (draft.kind === DECISION_KIND) throw new Refused(422, "A go or no-go is written by a person from its rescue report. An agent can't file one.");
  const kind = draft.kind && kinds.some((entry) => entry.id === draft.kind) ? draft.kind : NOT_SURE;
  const askedBy = draft.asked_by && listPeople(db).some((person) => person.name === draft.asked_by) ? draft.asked_by : undefined;
  return {
    title: draft.title,
    ...(draft.summary ? { summary: draft.summary } : {}),
    kind,
    ...(draft.team ? { team: draft.team } : {}),
    ...(askedBy ? { made_by: { name: askedBy } } : {}),
    ...(draft.output_url ? { output_url: draft.output_url } : {}),
    ...(draft.work_text ? { pasted: { text: draft.work_text, private: true } } : {}),
    made_with: [{ tool: name, ...(draft.model ? { model: draft.model } : {}), ...(draft.provider ? { provider: draft.provider } : {}), ...(draft.ran_in ? { ran_in: draft.ran_in } : {}), ...(draft.used_for ? { used_for: draft.used_for } : {}) }],
    // A source is checked by a person. An agent can name one; it arrives unchecked.
    sources: (draft.sources ?? []).map((source): Source => ({ title: source.title, ...(source.url ? { url: source.url } : {}), ...(source.path ? { local: { path: source.path } } : {}), checked: false, private: !!source.private })),
    // A check the agent ran is recorded as run by the agent, by name, and as its claim until evidence backs it.
    checks: (draft.checks ?? []).map((check): Check => ({ name: check.name, result: check.result, by: name, claimed: true, ...(check.note ? { note: check.note } : {}), ...(check.evidence ? { evidence: [evidenceFrom(db, name, check.evidence)] } : {}) })),
    cost: draft.cost ? { ...draft.cost, private: false } : undefined,
    next: { action: "", owner: fixOwner(db, askedBy) },
  };
}

export type Filed = { id: string; title: string; status: Receipt["status"]; risk: string | null; waits_for: string; link: string };

const filedFacts = (receipt: Receipt): Filed => ({
  id: receipt.id,
  title: receipt.work.title,
  status: receipt.status,
  risk: isGap(receipt.risk_tier) ? null : receipt.risk_tier.level,
  waits_for:
    receipt.status === "needs_fix"
      ? "A fix before anyone can sign it. A person on the desk owns that."
      : receipt.status === "recorded"
        ? "Nothing: this policy records work like this without a signature."
        : receipt.status === "stamped"
          ? "Nothing. A person signed it."
          : receipt.status === "withdrawn"
            ? "Nothing. A person withdrew it."
            : "A named person's stamp. An agent can't sign.",
  link: `/receipts/${receipt.id}`,
});

/** Files a draft. Policy sets its tier; the agent's own view of the risk is kept beside it, never used for it. */
export function fileAgentDraft(db: DatabaseSync, rawName: unknown, via: Via, raw: unknown, fromFile = false): Filed {
  const name = admit(db, rawName, via);
  const read = readAgentDraft(raw, fromFile);
  if (!read.ok) throw new Refused(422, `Nothing was filed. ${read.problems.join(" ")}`);
  const at = nowOn(db);
  if (draftsThisHour(db, name, at) >= DRAFTS_PER_HOUR) throw new Refused(409, `${name} has filed ${DRAFTS_PER_HOUR} drafts in the last hour, the most Inkfast takes. Nothing was filed. Try again later.`);
  const draft = read.value;
  // A handoff names a receipt this desk has. It only says where the work came from: it never changes a tier.
  if (draft.parent_receipt && !getReceipt(db, draft.parent_receipt)) throw new Refused(422, `Nothing was filed. There's no receipt ${draft.parent_receipt} on this desk to continue.`);
  const input = draftInput(db, name, draft);
  const receipt = createReceipt(db, { ...input, checks: input.checks.map(({ claimed: _claimed, evidence: _evidence, ...check }) => check) }, name, {
    asked: draft.asked,
    filed_by: { agent: name, via, at, ...(draft.suggested_risk ? { suggested_risk: draft.suggested_risk } : {}), ...(draft.suggested_reason ? { suggested_reason: draft.suggested_reason } : {}) },
    ...(accountFrom(draft) ? { account: accountFrom(draft) } : {}),
    ...(draft.parent_receipt ? { parent_receipt: draft.parent_receipt } : {}),
    ...(draft.handed_to ? { handed_to: draft.handed_to.trim() } : {}),
  });
  markChecks(db, receipt.id, input.checks);
  return filedFacts(receipt);
}

/** Writes an agent's checks onto its open draft as they are: each one its claim, with any evidence behind it. */
function markChecks(db: DatabaseSync, id: string, checks: Check[], account?: ReturnType<typeof accountFrom>) {
  const row = readRow(db, id);
  if (!row || row.state !== "open") return;
  const doc = { ...row.doc, checks: checks.length ? checks : row.doc.checks, work: account ? { ...row.doc.work, account } : row.doc.work };
  if (!updateReceipt(db, id, "open", doc, row.version)) throw new Refused(409, "Someone changed that draft just now. Try again.");
}

/** Adds to a draft this agent filed, while nobody has signed it. Sources still arrive unchecked; known costs stay. */
export function addToAgentDraft(db: DatabaseSync, rawName: unknown, id: unknown, raw: unknown): Filed {
  const name = admit(db, rawName, "mcp");
  const read = readAgentAddition(raw);
  if (!read.ok) throw new Refused(422, `Nothing was added. ${read.problems.join(" ")}`);
  const row = typeof id === "string" ? getReceipt(db, id) : undefined;
  if (!row || row.doc.work.filed_by?.agent !== name) throw new Refused(404, `${name} didn't file a draft with that id.`);
  if (row.state !== "open") throw new Refused(409, "That draft isn't open any more. Once a person signs or withdraws it, it doesn't change.");
  const doc = row.doc;
  const addition = read.value;
  const sources = [...(isGap(doc.sources) ? [] : doc.sources), ...(addition.sources ?? []).map((source): Source => ({ title: source.title, ...(source.url ? { url: source.url } : {}), ...(source.path ? { local: { path: source.path } } : {}), checked: false, private: !!source.private }))];
  const checks = [...(isGap(doc.checks) ? [] : doc.checks), ...(addition.checks ?? []).map((check): Check => ({ name: check.name, result: check.result, by: name, claimed: true, ...(check.note ? { note: check.note } : {}), ...(check.evidence ? { evidence: [evidenceFrom(db, name, check.evidence)] } : {}) }))];
  // Evidence for checks it already reported attaches to those checks; it can't back anyone else's.
  for (const piece of addition.evidence ?? []) {
    const index = checks.findIndex((check) => check.name === piece.check && check.by === name);
    if (index < 0) throw new Refused(404, `${name} didn't report a check called "${piece.check}" on this draft. Nothing was added.`);
    checks[index] = { ...checks[index], evidence: [...(checks[index].evidence ?? []), evidenceFrom(db, name, piece)] };
  }
  const account = accountFrom({ given: [...(doc.work.account?.given ?? []), ...(addition.given ?? [])], inferred: [...(doc.work.account?.inferred ?? []), ...(addition.inferred ?? [])], changed: [...(doc.work.account?.changed ?? []), ...(addition.changed ?? [])] });
  if (account && (account.given.length > 30 || account.inferred.length > 30 || account.changed.length > 30)) throw new Refused(422, "Each of given, inferred and changed holds at most 30 lines. Nothing was added.");
  const known = isGap(doc.cost) ? undefined : (doc.cost as Cost);
  const cost = { ...(addition.cost ?? {}), ...(known ?? {}), private: known?.private ?? false };
  const summary = addition.note ? [doc.work.summary, `Note from ${name}: ${addition.note}`].filter(Boolean).join("\n\n") : doc.work.summary;
  if ((summary ?? "").length > 6000) throw new Refused(422, "That draft's notes are full. Nothing was added.");
  const { title, kind, team, made_by, output_url, output, delivered_to } = doc.work;
  const updated = editReceipt(
    db,
    row.doc.id,
    { title, ...(summary ? { summary } : {}), kind, ...(team ? { team } : {}), ...(made_by ? { made_by } : {}), ...(output_url ? { output_url } : {}), ...(output ? { output } : {}), delivered_to: delivered_to ?? "", made_with: doc.made_with, sources: sources.length ? sources : undefined, checks: checks.length ? checks.map(({ claimed: _claimed, evidence: _evidence, ...check }) => check) : [], cost: Object.keys(cost).length > 1 ? cost : undefined, outcome: doc.outcome, next: doc.next ?? { action: "", owner: fixOwner(db, made_by?.name) } },
    row.version,
    name,
  );
  markChecks(db, row.doc.id, checks, account);
  return filedFacts(updated);
}

/** How a draft this agent filed stands now. An agent sees only its own drafts, and never a private value. */
export function agentStatus(db: DatabaseSync, rawName: unknown, id: unknown) {
  const name = admit(db, rawName, "mcp");
  const receipt = typeof id === "string" ? readReceipt(db, id) : undefined;
  if (!receipt || receipt.work.filed_by?.agent !== name) throw new Refused(404, `${name} didn't file a draft with that id.`);
  const signer = receipt.approved_by && !isGap(receipt.approved_by) ? receipt.approved_by : null;
  return {
    ...filedFacts(receipt),
    ...(signer ? { signed_by: signer.name, signed_at: signer.at } : {}),
    ...(receipt.withdrawn ? { withdrawn: { by: receipt.withdrawn.by, at: receipt.withdrawn.at, reason: receipt.withdrawn.reason } } : {}),
  };
}

/** The desk's policy, as an agent needs it to file well: the kinds of work and what each tier asks for. */
export function agentPolicy(db: DatabaseSync, rawName: unknown) {
  admit(db, rawName, "mcp");
  const preset = activePreset(db);
  return {
    policy: preset.name,
    kinds: kinds.filter((kind) => kind.id !== DECISION_KIND).map((kind) => ({ id: kind.id, name: kind.label, risk: preset.kinds[kind.id] ?? "high" })),
    not_sure: "Leave kind out, or send not_sure, if you don't know. It counts as high risk until a person picks.",
    tiers: Object.fromEntries((["low", "medium", "high"] as const).map((level) => [level, preset.tiers[level].rule])),
    rules: [
      "Policy sets the risk tier from the kind of work. Your suggested_risk can raise it, never lower it.",
      'When someone asks you to file a test, or to check the connection, use kind "test". A test receipt is labelled Test, kept out of real records, and never passes for a real approval.',
      "A named person signs. An agent can file a draft and add to it, never sign, approve or withdraw.",
      "Sources you name arrive unchecked. A person checks them.",
      `At most ${DRAFTS_PER_HOUR} drafts an hour and ${CALLS_PER_HOUR} calls an hour.`,
    ],
  };
}

// ---- The drop folder ----

export const inboxDir = () => join(dataDir(), "inbox");

/** Moves a file out of the inbox once it's read, with a note saying why if it was refused. */
function settle(file: string, where: "filed" | "refused", why?: string) {
  const dir = join(inboxDir(), where);
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = join(dir, `${stamp}-${file.replace(/\.reading$/, "")}`);
  renameSync(join(inboxDir(), file), target);
  if (why) writeFileSync(`${target}.why.txt`, `${why}\n`);
}

/**
 * Files every draft waiting in the drop folder, a few at a time. Each file is a draft in the same format the MCP
 * server takes, plus "agent". A file is claimed by renaming it first, so two passes can't file it twice.
 */
export function readInbox(db: DatabaseSync): { filed: number; refused: number } {
  const dir = inboxDir();
  if (!existsSync(dir)) return { filed: 0, refused: 0 };
  let filed = 0;
  let refused = 0;
  const waiting = readdirSync(dir).filter((file) => /^[\w.-]{1,120}\.json$/.test(file)).slice(0, FILES_PER_PASS);
  for (const file of waiting) {
    const claimed = `${file}.reading`;
    try {
      renameSync(join(dir, file), join(dir, claimed));
    } catch {
      continue;
    }
    try {
      if (statSync(join(dir, claimed)).size > MAX_BYTES) throw new Refused(422, `The file is bigger than ${MAX_BYTES / 1024} KB. Nothing was filed.`);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(join(dir, claimed), "utf8").replace(/^﻿/, ""));
      } catch {
        throw new Refused(422, "That file isn't readable JSON. Nothing was filed.");
      }
      const result = fileAgentDraft(db, (raw as { agent?: unknown })?.agent, "inbox", raw, true);
      settle(claimed, "filed", `Filed as ${result.id}: ${result.title}`);
      filed += 1;
    } catch (error) {
      settle(claimed, "refused", error instanceof Refused ? error.message : "Something went wrong reading it. Nothing was filed.");
      refused += 1;
      if (!(error instanceof Refused)) console.error(error);
    }
  }
  return { filed, refused };
}
