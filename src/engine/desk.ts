// The engine: every change to a receipt goes through here. Runs only on the server.
import { createHash, randomBytes } from "node:crypto";
import { hasOrigin, isModelHost } from "@/lib/model-origin";
import type { DatabaseSync } from "node:sqlite";
import { COST_PARTS, costOf } from "@/lib/costs";
import { DECISION_KIND, kinds, presetById, TEST_KIND } from "@/lib/policies";
import { decisionTiming, todayIn } from "@/lib/rescue-plan";
import { blockers, blockersOf, compareLevels, levelFor, NOT_SURE, project, signingProblem, REASON_MAX } from "@/lib/policy";
import { addendumHash, recheck, seal } from "@/lib/sealing.mjs";
import { dayAfter, EXCEPTION_MAX_DAYS, exceptionable, exceptionsOf } from "@/lib/outcome";
import { looksLikePath, toPath } from "@/lib/local-path";
import { fingerprintSources, networkSources } from "./sources";
import { isFinished, isGap, isStep, nextStepDone, type ApprovedException, type AgentAccount, type Evidence, type FiledBy, type SourceChange, type Addendum, type Check, type Cost, type Finished, type Gap, type NextStep, type Outcome, type Output, type Preset, type Receipt, type Source, type SourceFile, type Tool, type Update, type WithdrawalNote } from "@/lib/types";
import {
  appendAddendum,
  getFile,
  getReceipt,
  getRescue,
  getSalts,
  getSetting,
  inTransaction,
  insertReceipt,
  countHolding,
  receiptsHolding,
  listAddenda,
  listEveryone,
  listPeople,
  listReceipts,
  logEvent,
  putFile,
  putSalts,
  renamePerson,
  savePerson,
  setPersonLeft,
  setSetting,
  updateReceipt,
  type PersonRow,
  type Row,
  type Stored,
} from "./records";

/** A refusal in plain words, with the fields it's about. */
export class Refused extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409 | 422,
    message: string,
    public readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "Refused";
  }
}

export const nowOn = (db: DatabaseSync) => getSetting<string>(db, "clock") ?? new Date().toISOString();

/** Today's date on this desk, in its own time zone. */
export const todayOn = (db: DatabaseSync) => todayIn(nowOn(db), getSetting<{ time_zone?: string }>(db, "company")?.time_zone ?? "UTC");

export function activePreset(db: DatabaseSync): Preset {
  return presetById(getSetting<string>(db, "active_policy") ?? "standard");
}

/** A signed receipt, plus everything chained on since. A withdrawal on the chain is what makes it read as withdrawn. */
const withAddenda = (db: DatabaseSync, row: Row): Stored => {
  if (row.state !== "stamped") return row.doc;
  const addenda = listAddenda(db, row.doc.id);
  if (!addenda.length) return row.doc;
  const withdrawal = addenda.find((addendum) => addendum.field === "withdrawal");
  return { ...row.doc, addenda, ...(withdrawal ? { withdrawn: { reason: (withdrawal.value as WithdrawalNote).reason, by: withdrawal.by, at: withdrawal.at } } : {}) };
};

const read = (db: DatabaseSync, row: Row, preset = activePreset(db)) => project(withAddenda(db, row), row.state, preset);

export function readReceipt(db: DatabaseSync, id: string): Receipt | undefined {
  const row = getReceipt(db, id);
  return row && read(db, row);
}

export function readAll(db: DatabaseSync): Receipt[] {
  const preset = activePreset(db);
  return listReceipts(db).map((row) => read(db, row, preset));
}

/**
 * The receipts that say they replace this one, newest first. Worked out when it's asked for: the withdrawn receipt
 * holds nothing about it, so nothing signed ever changes. A replacement that was itself withdrawn doesn't count.
 */
export function replacementsOf(db: DatabaseSync, id: string): Receipt[] {
  return readAll(db)
    .filter((receipt) => receipt.work.replaces === id && receipt.status !== "withdrawn" && !receipt.withdrawn)
    .reverse();
}

/** Recomputes every hash on a stamped receipt from what's stored right now. */
export function recheckReceipt(db: DatabaseSync, id: string) {
  const row = getReceipt(db, id);
  if (!row || row.state !== "stamped") return null;
  return recheck(withAddenda(db, row), getSalts(db, id));
}

/** Every stamped receipt on a desk, rechecked. Used after a restore, so the result is a fact and not a hope. */
export function recheckAll(db: DatabaseSync) {
  const stamped = listReceipts(db).filter((row) => row.state === "stamped");
  return { total: stamped.length, matching: stamped.filter((row) => recheckReceipt(db, row.doc.id)?.ok).length };
}

// ---- The work itself and the desk's details ----

const MAX_FILE_BYTES = 20 * 1024 * 1024;

const keepBytes = (db: DatabaseSync, bytes: Buffer, name?: string, mediaType?: string): SourceFile => {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  putFile(db, { sha256, name: name ?? null, media_type: mediaType ?? null, size: bytes.length, bytes }, nowOn(db));
  return { sha256, size: bytes.length, ...(name ? { name } : {}), ...(mediaType ? { media_type: mediaType } : {}) };
};

/** Keeps a file on the desk. A hash on the receipt proves which contents were signed. */
export function storeFile(db: DatabaseSync, input: { name?: unknown; media_type?: unknown; base64?: unknown }): SourceFile {
  const name = text(input.name).slice(0, 200) || undefined;
  if (typeof input.base64 !== "string" || !input.base64) throw new Refused(422, "That file came through empty.");
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length === 0) throw new Refused(422, "That file came through empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new Refused(422, "That file is bigger than 20 MB, so it wasn't added. Link to it instead.");
  return keepBytes(db, bytes, name, text(input.media_type).slice(0, 100) || undefined);
}

/**
 * Pasted work becomes a file like any other. A file named on a receipt has to really be on this desk, with
 * its size as stored, so nobody can claim a hash for contents that aren't here.
 */
function withWorkOnDesk(db: DatabaseSync, input: unknown): unknown {
  if (typeof input !== "object" || input === null) return input;
  const { pasted, ...rest } = input as Record<string, unknown> & { pasted?: { text?: unknown; private?: unknown } };
  const draft: Record<string, unknown> = rest;
  if (pasted !== undefined) {
    const body = text(pasted?.text);
    if (body) {
      const kept = keepBytes(db, Buffer.from(body, "utf8"), undefined, "text/plain");
      draft.output = { kind: "text", sha256: kept.sha256, media_type: "text/plain", size: kept.size, private: pasted.private !== false } satisfies Output;
    }
  }
  const output = draft.output as Output | undefined;
  if (output !== undefined) {
    const stored = typeof output?.sha256 === "string" ? getFile(db, output.sha256) : undefined;
    if (!stored) throw new Refused(422, "That work isn't on this desk. Add it again.", { work: "That work isn't on this desk. Add it again." });
    draft.output = { kind: output.kind === "text" ? "text" : "file", sha256: stored.sha256, ...(stored.name ? { name: stored.name } : {}), ...(stored.media_type ? { media_type: stored.media_type } : {}), size: Number(stored.size), private: output.private !== false } satisfies Output;
  }
  if (Array.isArray(draft.sources)) {
    draft.sources = (draft.sources as Source[]).map((source) => {
      if (!source?.file) return source;
      const stored = getFile(db, source.file.sha256);
      if (!stored) throw new Refused(422, "That source file isn't on this desk. Add it again.", { sources: "That source file isn't on this desk. Add it again." });
      return { ...source, file: { sha256: stored.sha256, size: Number(stored.size), ...(stored.name ? { name: stored.name } : {}), ...(stored.media_type ? { media_type: stored.media_type } : {}) } };
    });
  }
  return draft;
}

export function saveCompany(db: DatabaseSync, input: unknown) {
  const { name, time_zone: zone } = (input ?? {}) as { name?: unknown; time_zone?: unknown };
  const clean = text(name);
  if (!clean) throw new Refused(422, "Say what your company is called.", { name: "Say what your company is called." });
  if (clean.length > 120) throw new Refused(422, "Keep the name to 120 characters.", { name: "Keep the name to 120 characters." });
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: String(zone) });
  } catch {
    throw new Refused(422, "Pick a time zone from the list.", { time_zone: "Pick a time zone from the list." });
  }
  inTransaction(db, () => {
    setSetting(db, "company", { name: clean, time_zone: String(zone) });
    logEvent(db, { at: nowOn(db), type: "company_saved" });
  });
}

export function savePersonOnDesk(db: DatabaseSync, input: unknown) {
  const { name, role, can_sign: canSign } = (input ?? {}) as { name?: unknown; role?: unknown; can_sign?: unknown };
  const clean = text(name);
  if (!clean) throw new Refused(422, "Say who this is.", { name: "Say who this is." });
  if (clean.length > 120) throw new Refused(422, "Keep the name to 120 characters.", { name: "Keep the name to 120 characters." });
  if (listEveryone(db).some((person) => person.name === clean && person.left_at)) {
    const message = `${clean} is on this desk as no longer here. Bring them back instead of adding them again.`;
    throw new Refused(409, message, { name: message });
  }
  inTransaction(db, () => {
    savePerson(db, { name: clean, role: text(role) || null, can_sign: canSign === true });
    logEvent(db, { at: nowOn(db), type: "person_saved", detail: { name: clean, can_sign: canSign === true } });
  });
}

/** Every text value in a stored receipt that is exactly this name, swapped for the new one. Nothing else moves. */
function swapName<T>(value: T, from: string, to: string): T {
  if (value === from) return to as T;
  if (Array.isArray(value)) return value.map((item) => swapName(item, from, to)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swapName(item, from, to)])) as T;
  return value;
}

/**
 * Fixes a name or a role. A name can change while only open, unsigned work names it: that work is still being
 * written, so it takes the fixed name too. Once anything signed, withdrawn, added after signing or rescued
 * names it, the name is part of the record, and the record doesn't change.
 */
export function changePerson(db: DatabaseSync, input: unknown) {
  const { name, new_name: newName, role } = (input ?? {}) as { name?: unknown; new_name?: unknown; role?: unknown };
  const from = text(name);
  const everyone = listEveryone(db);
  if (!everyone.some((person) => person.name === from)) throw new Refused(404, "That person isn't on this desk.");
  const to = text(newName) || from;
  if (to.length > 120) throw new Refused(422, "Keep the name to 120 characters.", { new_name: "Keep the name to 120 characters." });
  if (to !== from) {
    if (everyone.some((person) => person.name === to)) {
      const message = `${to} is already on this desk.`;
      throw new Refused(409, message, { new_name: message });
    }
    const held = countHolding(db, JSON.stringify(from));
    const holding = held.receipts ? receiptsHolding(db, JSON.stringify(from)) : [];
    // Open, unsigned work from this desk can follow the fix. A rebuilt receipt belongs to its rescue, which keeps the name.
    const unsigned = holding.filter((row) => row.state === "open" && row.doc.provenance === "live");
    const fixed = held.receipts - unsigned.length;
    if (fixed + held.notes + held.rescues > 0) {
      const parts = [
        fixed ? (fixed === 1 ? "1 receipt that was signed or withdrawn" : `${fixed} receipts that were signed or withdrawn`) : "",
        held.notes ? (held.notes === 1 ? "1 note added to a receipt" : `${held.notes} notes added to receipts`) : "",
        held.rescues ? (held.rescues === 1 ? "1 pilot rescue" : `${held.rescues} pilot rescues`) : "",
      ].filter(Boolean);
      const named = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
      const message = `${from} is named on ${named}, and what's on record doesn't change. To use a new name from now on, add it as a new person, then mark ${from} as no longer here. Both names stay on record.`;
      throw new Refused(409, message, { new_name: message });
    }
  }
  const at = nowOn(db);
  const followed: string[] = [];
  inTransaction(db, () => {
    if (to !== from) {
      for (const row of receiptsHolding(db, JSON.stringify(from))) {
        if (row.state !== "open" || row.doc.provenance !== "live") continue;
        if (!updateReceipt(db, row.id, row.state, swapName(row.doc, from, to), row.version)) throw new Refused(409, "Someone changed a receipt just now. Try again.");
        logEvent(db, { receipt_id: row.id, at, type: "name_fixed", detail: { from, to } });
        followed.push(row.id);
      }
    }
    renamePerson(db, from, to, text(role) || null);
    logEvent(db, { at, type: "person_changed", detail: { from, to, role: text(role) || null, ...(followed.length ? { receipts: followed } : {}) } });
  });
  return { receipts: followed.length };
}

/**
 * Marks someone as no longer here, or brings them back. Nobody is deleted: everything they made, signed or own
 * stays exactly as it is. They just stop being offered for new work, ownership and signatures.
 */
export function setPersonHere(db: DatabaseSync, input: unknown) {
  const { name, here } = (input ?? {}) as { name?: unknown; here?: unknown };
  const clean = text(name);
  const person = listEveryone(db).find((entry) => entry.name === clean);
  if (!person) throw new Refused(404, "That person isn't on this desk.");
  const at = nowOn(db);
  if (here === true) {
    if (!person.left_at) return;
    inTransaction(db, () => {
      setPersonLeft(db, clean, null);
      logEvent(db, { at, type: "person_back", detail: { name: clean } });
    });
    return;
  }
  if (person.left_at) return;
  const stillHere = listPeople(db).filter((entry) => entry.name !== clean);
  if (stillHere.length === 0) throw new Refused(409, "Add someone else first. A desk needs at least one person on it.");
  if (person.can_sign && !stillHere.some((entry) => entry.can_sign)) {
    throw new Refused(409, `${clean} is the only named approver. Make someone else a named approver first, or work that needs one could never be signed.`);
  }
  inTransaction(db, () => {
    setPersonLeft(db, clean, at);
    logEvent(db, { at, type: "person_left", detail: { name: clean } });
  });
}

// ---- Making and changing open work ----

/** Only these may be set from outside. Everything else about a receipt belongs to policy or to the engine. */
const ALLOWED = new Set(["title", "summary", "kind", "team", "made_by", "output_url", "output", "pasted", "delivered_to", "replaces", "decides", "decision", "made_with", "sources", "checks", "cost", "outcome", "next"]);

/** Named so the refusal can say why, instead of quietly ignoring an attempt to set them. */
const FORBIDDEN: Record<string, string> = {
  risk_tier: "Policy sets the risk tier. Leave it out.",
  tier: "Policy sets the risk tier. Leave it out.",
  level: "Policy sets the risk tier. Leave it out.",
  set_by: "Policy sets the risk tier. Leave it out.",
  policy: "Policy sets the risk tier. Leave it out.",
  status: "Inkfast works out the status. Leave it out.",
  stamp: "A stamp comes from signing, not from saving.",
  approved_by: "An approval comes from signing, not from saving.",
  budget_usd: "Policy sets the budget. Leave it out.",
  id: "Inkfast gives each receipt its id.",
  created_at: "Inkfast records when a receipt was opened.",
  provenance: "Inkfast records where a receipt came from.",
  filed_by: "Only an agent filing a draft is recorded as filing it.",
  asked: "Only an agent filing a draft records what it was asked.",
  spec_version: "Inkfast sets the format version.",
};

export type Draft = {
  title: string;
  summary?: string;
  kind: string;
  team?: string;
  made_by?: { name: string; role?: string };
  output_url?: string;
  output?: Output;
  delivered_to?: string | null;
  made_with: Tool[] | Gap;
  sources: Source[] | Gap;
  checks: Check[] | Gap;
  cost: Omit<Cost, "budget_usd"> | Gap;
  outcome?: Outcome | null;
  next?: NextStep | null;
  /** The withdrawn receipt this replaces. Only ever set when the receipt is made. */
  replaces?: string;
  /** The rescue this is the go or no-go for, and which way it went. Only ever set when the receipt is made. */
  decides?: string;
  decision?: "go" | "no_go";
};

const isWebAddress = (value: unknown) => {
  try {
    const { protocol } = new URL(String(value));
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

const isCalendarDate = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const isAmount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function refuseWhatsNotAllowed(input: Record<string, unknown>) {
  for (const key of Object.keys(input)) {
    if (FORBIDDEN[key]) throw new Refused(422, FORBIDDEN[key], { [key]: FORBIDDEN[key] });
    if (!ALLOWED.has(key)) throw new Refused(422, `A receipt has no field called ${key}.`, { [key]: "Not a field on a receipt." });
  }
  // A tier can't come in through the back of the cost either.
  if (typeof input.cost === "object" && input.cost !== null && "budget_usd" in input.cost) throw new Refused(422, FORBIDDEN.budget_usd, { cost: FORBIDDEN.budget_usd });
}

const COST_BOX = {
  total_usd: { field: "cost_total", message: "Enter the total as a number, like 40 or 12.50, or leave it blank." },
  tokens: { field: "cost_tokens", message: "Enter tokens as a whole number, like 62000, or leave it blank." },
  tool_fees_usd: { field: "cost_fees", message: "Enter tool fees as a number, like 9.50, or leave it blank." },
  hours: { field: "cost_hours", message: "Enter hours as a number, like 1 or 2.5, or leave it blank." },
} as const;

const NO_COST: Gap = { missing: true, reason: "Nobody recorded what this cost." };

/** Reads what's known of a cost. Each box stands alone, and a typed 0 stays 0. Nothing filled in at all is a gap. */
function readCost(raw: unknown, errors: Record<string, string>): Cost | Gap {
  if (isGap(raw)) return raw;
  if (raw === undefined || raw === null) return NO_COST;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    errors.cost_total = COST_BOX.total_usd.message;
    return NO_COST;
  }
  const typed = raw as Cost;
  const parts: Partial<Cost> = {};
  for (const part of COST_PARTS) {
    const value = typed[part];
    if (value === undefined) continue;
    if (!isAmount(value) || (part === "tokens" && !Number.isInteger(value))) errors[COST_BOX[part].field] = COST_BOX[part].message;
    else parts[part] = value;
  }
  if (Object.keys(parts).length === 0) return NO_COST;
  return { ...parts, ...(typed.rough ? { rough: true } : {}), private: !!typed.private };
}

const OUTCOME_TYPE_PROBLEM = "Pick a number, a decision or a deliverable, or leave it blank.";

/** Reads what's known of an outcome: its type, a sentence, or both. Neither one means it isn't known yet. */
function readOutcome(raw: unknown, errors: Record<string, string>, field = "outcome"): Outcome | null {
  if (raw === undefined || raw === null) return null;
  const typed = raw as Outcome;
  const summary = text(typed.summary);
  if (typed.type !== undefined && !["decision", "deliverable", "number"].includes(typed.type)) errors[field] = OUTCOME_TYPE_PROBLEM;
  if (!typed.type && !summary) return null;
  return { ...(typed.type ? { type: typed.type } : {}), ...(summary ? { summary } : {}), private: !!typed.private };
}

/** Checks a draft and returns it clean. Every message is meant to be read by the person who typed it. */
function cleanDraft(input: unknown, people: PersonRow[]): Draft {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Refused(400, "That wasn't a receipt.");
  const raw = input as Record<string, unknown>;
  refuseWhatsNotAllowed(raw);

  const errors: Record<string, string> = {};
  const title = text(raw.title);
  if (!title) errors.title = "Say what was made, in one line.";
  else if (title.length > 120) errors.title = "Keep this to one line, 120 characters at most.";

  const kind = text(raw.kind);
  if (kind !== NOT_SURE && !kinds.some((k) => k.id === kind)) errors.kind = "Pick the kind of work, or choose Not sure yet. Your policy uses it to set the risk tier.";
  // A go or no-go belongs to a rescue. Nobody files other work under it, and a go or no-go is never filed as something else.
  const decides = text(raw.decides);
  if (kind === DECISION_KIND && !decides) errors.kind = "A go or no-go is written from its rescue report, in week 4. Pick another kind for this work.";
  if (decides && kind !== DECISION_KIND) errors.kind = "A go or no-go for a rescue is always filed as a go or no-go decision.";

  if (raw.output_url !== undefined && raw.output_url !== "" && !isWebAddress(raw.output_url)) errors.output_url = "Use a full web address, starting with http or https, or leave this blank.";

  // A blank tool is a gap, and "what it was used for" with no tool named is kept rather than thrown away.
  const NO_TOOL: Gap = { missing: true, reason: "Nobody recorded which tool made this." };
  const rawTools = (raw.made_with ?? []) as Tool[] | Gap;
  let madeWith: Tool[] | Gap = NO_TOOL;
  if (isGap(rawTools)) madeWith = rawTools;
  else if (!Array.isArray(rawTools)) errors.made_with = "List the tools, or leave this blank.";
  else {
    const named = rawTools.filter((t) => text(t?.tool) || text(t?.used_for)).map((t) => ({ ...t, tool: text(t.tool) || "Tool not named" }));
    // A model's origin is optional. Blank parts are left out, so a tool without one seals exactly as before.
    for (const tool of named) {
      const provider = text(tool.provider);
      if (provider) tool.provider = provider.slice(0, 120);
      else delete tool.provider;
      if (tool.ran_in === undefined || (tool.ran_in as unknown) === "") delete tool.ran_in;
      else if (!isModelHost(tool.ran_in)) errors.made_with = "Say where the model ran: the provider's cloud, this computer, or not known.";
    }
    if (named.length) madeWith = named;
  }

  // An empty list is nobody writing the sources down, and "every source is checked" can't be true of that.
  const NO_SOURCES: Gap = { missing: true, reason: "Nobody recorded the sources." };
  const sources = (raw.sources === undefined || raw.sources === null || (Array.isArray(raw.sources) && raw.sources.length === 0) ? NO_SOURCES : raw.sources) as Source[] | Gap;
  if (!isGap(sources)) {
    if (!Array.isArray(sources)) errors.sources = "List the sources, or leave this blank.";
    else if (sources.some((s) => !text(s?.title))) errors.sources = "Give every source a name.";
    else if (sources.some((s) => s.url !== undefined && s.url !== "" && !isWebAddress(s.url))) errors.sources = "Source links need a full web address, starting with http or https.";
    else if (sources.some((s) => s.checked && !text(s.checked_by))) errors.sources = "Say who checked each checked source.";
    else if (sources.some((s) => s.local !== undefined && (typeof s.local?.path !== "string" || !looksLikePath(s.local.path) || s.local.path.length > 1000))) errors.sources = "A file on this computer needs its full path, like C:\Finance\q3.xlsx.";
  }

  const checks = (raw.checks ?? []) as Check[] | Gap;
  if (!isGap(checks)) {
    if (!Array.isArray(checks)) errors.checks = "List the checks, or leave this blank.";
    else if (checks.some((c) => !text(c?.name) || !text(c?.by) || !["passed", "failed", "not_run", "not_applicable"].includes(c?.result))) errors.checks = "Each check needs a name, a result and who did it.";
    // Evidence and the claimed mark are set by the engine: by an agent's filing, or by attaching evidence here.
    else if (checks.some((c) => c?.evidence !== undefined || c?.claimed !== undefined)) errors.checks = "Evidence is attached to a check on its receipt, not typed in.";
  }

  const cost = readCost(raw.cost, errors);
  const outcome = readOutcome(raw.outcome, errors);

  const next = (raw.next ?? null) as NextStep | null;
  if (next !== null) {
    const problem = nextProblem(next, people, true);
    if (problem) errors[problem.field] = problem.message;
  }

  if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);

  return {
    title,
    kind,
    summary: text(raw.summary) || undefined,
    team: text(raw.team) || undefined,
    made_by: text((raw.made_by as Draft["made_by"])?.name) ? (raw.made_by as Draft["made_by"]) : undefined,
    output_url: text(raw.output_url) || undefined,
    output: raw.output as Output | undefined,
    delivered_to: text(raw.delivered_to) || null,
    replaces: text(raw.replaces) || undefined,
    ...(decides ? { decides, ...(raw.decision === "go" || raw.decision === "no_go" ? { decision: raw.decision } : {}) } : {}),
    // A person makes a decision. Saying no tool was recorded would be true and beside the point.
    made_with: decides ? { missing: true, reason: "A person made this decision. No AI tool did." } : madeWith,
    // A file on this computer arrives as a path only. Its fingerprint is taken when the receipt is signed, never sent in.
    sources: isGap(sources) ? sources : sources.map(({ local, ...s }) => ({ ...s, url: s.url || undefined, private: !!s.private, checked: !!s.checked, ...(local?.path ? { local: { path: toPath(local.path) } } : {}) })),
    checks,
    cost,
    outcome,
    next: next && cleanStep(next),
  };
}

function nextProblem(next: Partial<NextStep> | null | undefined, people: PersonRow[], actionCanWait = false): { field: string; message: string } | null {
  if (!actionCanWait && !text(next?.action)) return { field: "next_action", message: "Write what happens next, so someone can act on it." };
  if (!text(next?.owner)) return { field: "next_owner", message: "Pick who owns what happens next." };
  if (!people.some((p) => p.name === next?.owner)) return { field: "next_owner", message: `${next?.owner} isn't on your list of people.` };
  if (next?.by !== undefined && next.by !== "" && !isCalendarDate(next.by)) return { field: "next_by", message: "That isn't a date. Pick one, or leave it blank." };
  return null;
}

/** A step as it's kept: a blank date isn't a date, so it isn't stored as one. */
const cleanStep = (next: NextStep): NextStep => ({ action: text(next.action), owner: text(next.owner), ...(text(next.by) ? { by: text(next.by) } : {}) });

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** 80 random bits, so a verify link can't be guessed by counting. */
export function newId() {
  let bits = 0;
  let value = 0;
  let out = "r-";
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

/** What an AI agent's draft carries besides the work: what it was asked, and who filed it. Set only by the engine. */
export type AgentFiling = { asked?: string; filed_by?: FiledBy; account?: AgentAccount; parent_receipt?: string; handed_to?: string };

function toDoc(draft: Draft, id: string, createdAt: string, filing: AgentFiling = {}): Stored {
  const { title, summary, kind, team, made_by, output_url, output, delivered_to, replaces, decides, decision, made_with, sources, checks, cost, outcome, next } = draft;
  return {
    // v0.5 only when a tool carries its model's origin. Every other receipt is written exactly as before.
    spec_version: Array.isArray(made_with) && made_with.some(hasOrigin) ? "0.5" : "0.3",
    id,
    created_at: createdAt,
    provenance: "live",
    work: { title, summary, kind, team, made_by, output_url, output, delivered_to, ...(replaces ? { replaces } : {}), ...(decides ? { decides, ...(decision ? { decision } : {}) } : {}), ...(filing.asked ? { asked: filing.asked } : {}), ...(filing.filed_by ? { filed_by: filing.filed_by } : {}), ...(filing.account ? { account: filing.account } : {}), ...(filing.parent_receipt ? { parent_receipt: filing.parent_receipt } : {}), ...(filing.handed_to ? { handed_to: filing.handed_to } : {}) },
    made_with,
    sources,
    checks,
    cost: cost as Cost | Gap,
    outcome: outcome ?? null,
    next: next ?? null,
  };
}

/** A blank "what needs fixing" uses what's stopping the stamp. Work with nothing to fix has no use for one. */
function settleNext(doc: Stored, preset: Preset): Stored {
  if (!isStep(doc.next) || text(doc.next.action)) return doc;
  const receipt = project(doc, "open", preset);
  return { ...doc, next: receipt.status === "needs_fix" ? { ...doc.next, action: blockers(receipt, preset).join(" ") } : null };
}

/** A receipt that comes out needing a fix has to say who fixes it. Every action ends with what's next. */
function requireFixOwner(db: DatabaseSync, doc: Stored, preset: Preset) {
  const receipt = project(doc, "open", preset);
  if (receipt.status === "needs_fix" && !receipt.next) {
    throw new Refused(422, "This can't be stamped yet, so say who fixes it.", { next_owner: "Pick who owns the fix." });
  }
}

/** The go or no-go receipts written for one rescue: the signed one that stands, and one still waiting for a stamp. Withdrawn ones don't count. */
export function decisionsFor(db: DatabaseSync, rescueId: string): { signed?: Receipt; open?: Receipt; withdrawn?: Receipt } {
  const all = readAll(db).filter((receipt) => receipt.provenance === "live" && receipt.work.decides === rescueId);
  const signed = all
    .filter((receipt) => receipt.status === "stamped" && !receipt.withdrawn)
    .sort((a, b) => (b.stamp?.stamped_at ?? "").localeCompare(a.stamp?.stamped_at ?? ""))[0];
  const open = all.find((receipt) => receipt.status === "waiting" || receipt.status === "needs_fix");
  // The last one that was signed and then taken back. It doesn't stand, and the report still says it happened.
  const withdrawn = all
    .filter((receipt) => receipt.status === "stamped" && receipt.withdrawn)
    .sort((a, b) => (b.withdrawn?.at ?? "").localeCompare(a.withdrawn?.at ?? ""))[0];
  return { ...(signed ? { signed } : {}), ...(open ? { open } : {}), ...(withdrawn ? { withdrawn } : {}) };
}

/**
 * A go or no-go arrives as a few answers: which rescue, which way, why, who is writing it, and that they've
 * read the report. This turns those into a whole receipt. The kind, the title and the source are worked out
 * here, never taken from the request, so nothing can file a decision as lower-risk work.
 */
function decisionInput(db: DatabaseSync, raw: Record<string, unknown>): Record<string, unknown> {
  const id = text(raw.decides);
  const row = getRescue(db, id);
  if (!row) throw new Refused(422, "That rescue isn't on this desk.", { decides: "That rescue isn't on this desk." });
  if (row.state === "set_aside") throw new Refused(409, "This rescue was set aside, so there's nothing left to decide.");
  if (!row.doc.started) throw new Refused(409, "Start the rescue first. The go or no-go comes at the end of it.");
  const standing = decisionsFor(db, id);
  if (standing.signed) throw new Refused(409, "This rescue already has a signed go or no-go. To change it, withdraw that receipt and write its replacement.");
  if (standing.open) throw new Refused(409, "A go or no-go for this rescue is already written and waiting for a stamp. Sign that one, or withdraw it to write another.");

  const errors: Record<string, string> = {};
  const maker = text((raw.made_by as { name?: unknown } | undefined)?.name);
  if (!listPeople(db).some((person) => person.name === maker)) errors.made_by = "Pick who is writing this decision from your people.";
  if (raw.read_report !== true) errors.read_report = "Read the rescue report first, then tick this.";
  const said = raw.decision === undefined || raw.decision === null || raw.decision === "";
  // The decision and its reason are the one thing this receipt is for, so it isn't saved without them.
  if (said || (raw.decision !== "go" && raw.decision !== "no_go")) errors.decision = "Choose go or no-go.";
  const why = text((raw.outcome as Outcome | undefined)?.summary);
  if (!why) errors.outcome = "Say why, in a sentence or two.";
  else if (why.length > 600) errors.outcome = "Keep the reason to 600 characters.";
  if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);

  const pilot = row.doc.pilot;
  return {
    title: `Go or no-go: ${pilot.name}`.slice(0, 120),
    // The receipt says when in the plan the decision was written. A go or no-go on day one is allowed, and it mustn't read as if four weeks had run.
    summary: `The go or no-go on the rescue of the ${pilot.name} pilot, written ${decisionTiming(row.doc.started.week1, todayIn(nowOn(db), getSetting<{ time_zone?: string }>(db, "company")?.time_zone ?? "UTC")).words}.`,
    kind: DECISION_KIND,
    ...(pilot.team ? { team: pilot.team } : {}),
    made_by: raw.made_by,
    decides: id,
    decision: raw.decision,
    ...(raw.replaces ? { replaces: raw.replaces } : {}),
    // What the decision rests on is the rescue report, and the person writing it has said they read it.
    sources: [{ title: `The rescue report for ${pilot.name}`, checked: true, checked_by: maker, private: false }],
    checks: [],
    outcome: { type: "decision", summary: why, private: false },
  };
}

/** Saves new work. Policy decides its tier. Nothing in the request can. */
export function createReceipt(db: DatabaseSync, input: unknown, actor?: string, filing: AgentFiling = {}): Receipt {
  const onDesk = withWorkOnDesk(db, input);
  const isDecision = typeof onDesk === "object" && onDesk !== null && text((onDesk as Record<string, unknown>).decides) !== "";
  const draft = cleanDraft(isDecision ? decisionInput(db, onDesk as Record<string, unknown>) : onDesk, listPeople(db));
  // A new receipt may replace one that was withdrawn. The old receipt isn't touched: this one carries the link.
  if (draft.replaces) {
    const old = readReceipt(db, draft.replaces);
    if (!old || old.provenance !== "live") throw new Refused(422, "The receipt this is meant to replace isn't on this desk.", { replaces: "That receipt isn't on this desk." });
    if (old.status !== "withdrawn" && !old.withdrawn) throw new Refused(422, "Only withdrawn work can be replaced. Withdraw the old receipt first.", { replaces: "Withdraw the old receipt first." });
  }
  const preset = activePreset(db);
  const at = nowOn(db);
  const doc = settleNext(toDoc(draft, newId(), at, filing), preset);
  requireFixOwner(db, doc, preset);
  const detail = { ...(draft.replaces ? { replaces: draft.replaces } : {}), ...(filing.filed_by ? { agent: filing.filed_by.agent, via: filing.filed_by.via } : {}) };
  return inTransaction(db, () => {
    insertReceipt(db, "open", doc);
    logEvent(db, { receipt_id: doc.id, at, actor: actor ?? doc.work.made_by?.name ?? null, type: "made", ...(Object.keys(detail).length ? { detail } : {}) });
    return project(doc, "open", preset);
  });
}

const openRow = (db: DatabaseSync, id: string) => {
  const row = getReceipt(db, id);
  if (!row) throw new Refused(404, "There's no receipt with that id.");
  if (row.state === "stamped") throw new Refused(409, "This receipt is stamped. A stamped receipt doesn't change.");
  if (row.state === "withdrawn") throw new Refused(409, "This receipt was withdrawn.");
  if (row.doc.provenance === "rebuilt") throw new Refused(409, "A rebuilt receipt shows what a stalled pilot left behind. It can't be changed from here.");
  return row;
};

/**
 * Changes open work. A kind can raise the tier but never lower it: lowering a tier by renaming the work
 * is exactly the move policy exists to stop, so that takes withdrawing this one and starting again.
 */
export function editReceipt(db: DatabaseSync, id: string, input: unknown, expectedVersion: number, actor?: string): Receipt {
  const row = openRow(db, id);
  // A decision is a few words, and changing them changes the decision. That takes withdrawing it and writing it again.
  if (row.doc.work.decides) throw new Refused(409, "A go or no-go isn't changed once it's written. To change it, withdraw it and write it again.");
  if (row.version !== expectedVersion) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
  const draft = cleanDraft(withWorkOnDesk(db, input), listPeople(db));
  const preset = activePreset(db);
  const before = levelFor(row.doc.work.kind, preset);
  const after = levelFor(draft.kind, preset);
  // "Not sure yet" is only a way to start. Going back to it would be a way around the rule below.
  const wasNotSure = row.doc.work.kind === NOT_SURE;
  if (draft.kind === NOT_SURE && !wasNotSure) {
    const message = "Once a receipt has a kind, it can't go back to Not sure yet. To file this as something else, withdraw it and start a new receipt.";
    throw new Refused(422, message, { kind: message });
  }
  if (draft.kind === TEST_KIND && row.doc.work.kind !== TEST_KIND) {
    const message = "Real work can't become a test after it's made, so it can't drop out of your records. To file a test, start a new receipt.";
    throw new Refused(422, message, { kind: message });
  }
  if (!wasNotSure && compareLevels(after, before) < 0) {
    const message = "A change of kind can't lower a receipt's risk tier. To file this as something else, withdraw it and start a new receipt.";
    throw new Refused(422, message, { kind: message });
  }
  // What a receipt replaces is fixed when it's made. A change can't add it, drop it or point it elsewhere.
  draft.replaces = row.doc.work.replaces;
  // So is what an agent was asked, which agent filed it, and the handoff it reported. A person changing the draft keeps them.
  // A check's evidence, and whether an agent claimed it, belong to that check: a change made on the form keeps them.
  if (!isGap(draft.checks) && !isGap(row.doc.checks)) {
    const before = row.doc.checks;
    draft.checks = draft.checks.map((check) => {
      const was = before.find((old) => old.name === check.name && old.by === check.by);
      if (!was) return check;
      return { ...check, ...(was.claimed ? { claimed: true as const } : {}), ...(was.evidence ? { evidence: was.evidence } : {}) };
    });
  }
  const doc = settleNext(toDoc(draft, id, row.doc.created_at, { asked: row.doc.work.asked, filed_by: row.doc.work.filed_by, account: row.doc.work.account, parent_receipt: row.doc.work.parent_receipt, handed_to: row.doc.work.handed_to }), preset);
  requireFixOwner(db, doc, preset);
  const at = nowOn(db);
  return inTransaction(db, () => {
    if (!updateReceipt(db, id, "open", doc, expectedVersion)) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
    logEvent(db, { receipt_id: id, at, actor, type: "edited" });
    if (draft.kind !== row.doc.work.kind) logEvent(db, { receipt_id: id, at, actor, type: "kind_changed", detail: { from: row.doc.work.kind, to: draft.kind, from_level: before, to_level: after } });
    return project(doc, "open", preset);
  });
}

/**
 * Takes work back, with a reason. Open work simply stops. Signed work can't be rewritten, so its withdrawal is one
 * more record chained onto the seal: what was signed stays exactly as it was, and every link to it now says no.
 */
export function withdrawReceipt(db: DatabaseSync, id: string, input: { reason?: string; by?: string }): Receipt {
  const errors: Record<string, string> = {};
  if (!text(input.reason)) errors.reason = "Say why this is being withdrawn.";
  if (!text(input.by)) errors.by = "Say who is withdrawing it.";
  else if (!listPeople(db).some((person) => person.name === text(input.by))) errors.by = "Pick who is withdrawing this from your list of people.";

  const found = getReceipt(db, id);
  if (found?.state === "stamped") {
    if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);
    return inTransaction(db, () => {
      if (listAddenda(db, id).some((addendum) => addendum.field === "withdrawal")) throw new Refused(409, "This signed receipt was already withdrawn. It can only happen once.");
      const addendum = chainOn(db, found, "withdrawal", { reason: text(input.reason), private: false }, text(input.by));
      logEvent(db, { receipt_id: id, at: addendum.at, actor: addendum.by, type: "withdrawn_after_signing", detail: { reason: text(input.reason) } });
      return read(db, getReceipt(db, id)!);
    });
  }

  const row = openRow(db, id);
  if (Object.keys(errors).length) throw new Refused(422, "A few things need another look.", errors);
  const at = nowOn(db);
  const doc: Stored = { ...row.doc, withdrawn: { reason: text(input.reason), by: text(input.by), at } };
  return inTransaction(db, () => {
    if (!updateReceipt(db, id, "withdrawn", doc, row.version)) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
    logEvent(db, { receipt_id: id, at, actor: text(input.by), type: "withdrawn", detail: { reason: text(input.reason) } });
    return project(doc, "withdrawn", activePreset(db));
  });
}

// ---- Signing ----

const markFor = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts[parts.length - 1]}` : parts[0];
};

const freshSalt = () => randomBytes(16).toString("hex");

/**
 * Approves and seals. Policy is checked here, on the server, whatever the screen showed. The approver,
 * what happens next, and who owns it are all required. Once this lands, the receipt doesn't change.
 */
export function stampReceipt(
  db: DatabaseSync,
  id: string,
  input: {
    approver?: unknown;
    next?: unknown;
    exceptions?: unknown;
    network_files?: unknown;
  },
): Receipt {
  const takes = ["approver", "next", "exceptions", "network_files"];
  const said = "A stamp only takes who is signing, what happens next, any checks approved as exceptions and whether a file on another computer may be opened.";
  for (const key of Object.keys(input)) {
    if (!takes.includes(key)) throw new Refused(422, FORBIDDEN[key] ?? said, { [key]: FORBIDDEN[key] ?? "Not part of a stamp." });
  }
  return inTransaction(db, () => {
    const row = openRow(db, id);
    const preset = activePreset(db);
    const people = listPeople(db);
    const receipt = project(row.doc, "open", preset);
    const approver = text(input.approver);
    const next = input.next as NextStep | Finished | null | undefined;
    const finished = isFinished(next);

    const errors: Record<string, string> = {};
    if (!approver) errors.approver = "Say who is signing this.";
    else {
      const problem = signingProblem(receipt, approver, people, preset);
      if (problem) errors.approver = problem;
    }
    // Nothing next is a choice someone makes on purpose. It's never what happens by leaving this out.
    if (!next) errors.next_choice = "Choose one: say what happens next, or mark this as finished.";
    // A no-go stops a pilot, and stopping one is work somebody owns. It's never "nothing next".
    else if (finished && row.doc.work.decides && row.doc.work.decision === "no_go") errors.next_choice = "A no-go stops the pilot, so someone has to wind it down. Pick who.";
    else if (!finished) {
      const nextIssue = nextProblem(next, people);
      if (nextIssue) errors[nextIssue.field] = nextIssue.message;
    }
    // A check that's Fail or Unknown can be approved as an exception: a reason and a last day, sealed with the signature.
    const chosen = readExceptions(input.exceptions, receipt.checks, todayOn(db), errors);
    // A file on another computer is opened only with a yes, because opening it sends that computer this one's sign-in.
    const network = networkSources(receipt.sources);
    if (input.network_files !== undefined && typeof input.network_files !== "boolean") errors.network_files = "Answer yes or no: may Inkfast open the file on another computer? Nothing was signed.";
    else if (network.length && input.network_files === undefined)
      errors.network_files = `${network.length === 1 ? `“${network[0].title}” is a file` : `${network.map((source) => `“${source.title}”`).join(", ")} are files`} on another computer. Say whether Inkfast may open ${network.length === 1 ? "it" : "them"} over the network to fingerprint ${network.length === 1 ? "it" : "them"}. Nothing was signed.`;
    if (Object.keys(errors).length) throw new Refused(422, "This can't be stamped yet.", errors);

    // Anything else in the way, like unchecked sources, still stops the signature. Only checks can be excepted.
    const stops = isGap(receipt.risk_tier) ? [] : blockersOf(receipt.checks, receipt.sources, receipt.risk_tier.level, preset, new Set(chosen.map((exception) => exception.check)));
    if (stops.length) throw new Refused(422, "This can't be stamped yet.", { blockers: stops.join(" ") });

    const at = nowOn(db);
    const person = people.find((p) => p.name === approver)!;
    const signed = {
      ...receipt,
      // Every source that's a file on this computer is fingerprinted now, inside the seal.
      sources: fingerprintSources(receipt.sources, at, input.network_files === true),
      status: "stamped" as const,
      approved_by: {
        name: person.name,
        ...(person.role ? { role: person.role } : {}),
        at,
        ...(chosen.length ? { exceptions: chosen } : {}),
      },
      next: finished ? ({ finished: true } as const) : cleanStep(next as NextStep),
      stamp: { mark: markFor(person.name), stamped_at: at },
    };
    const { stamp, salts } = seal(signed, freshSalt);
    const doc = { ...signed, stamp } as Receipt;
    if (!updateReceipt(db, id, "stamped", doc, row.version)) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
    putSalts(db, id, salts);
    const detail = {
      ...(chosen.length ? { exceptions: chosen.map((exception) => ({ check: exception.check, until: exception.until })) } : {}),
      ...(network.length ? { network_files: input.network_files === true ? "opened" : "not_read" } : {}),
    };
    logEvent(db, { receipt_id: id, at, actor: person.name, type: "stamped", ...(Object.keys(detail).length ? { detail } : {}) });
    return doc;
  });
}

/**
 * The checks a signer is approving as exceptions, each with a reason and a last day. Only a check that's Fail or
 * Unknown on this receipt can be one, and only once.
 */
function readExceptions(input: unknown, checks: Check[] | Gap, today: string, errors: Record<string, string>): ApprovedException[] {
  if (input === undefined || input === null) return [];
  const say = (message: string) => {
    errors.exceptions ??= `${message} Nothing was signed.`;
    return [];
  };
  if (!Array.isArray(input)) return say("List the checks to approve as exceptions.");
  const open = new Set(exceptionable(checks).map((check) => check.name));
  const out: ApprovedException[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Object.keys(raw).some((key) => !["check", "reason", "until"].includes(key))) return say("Each exception takes a check, a reason and a last day.");
    const item = raw as { check?: unknown; reason?: unknown; until?: unknown };
    const check = typeof item.check === "string" ? item.check : "";
    const quoted = `\u201c${check}\u201d`;
    if (!open.has(check)) return say(`${check ? quoted : "That"} isn't a check on this receipt that's Fail or Unknown, so it can't be approved as an exception.`);
    if (out.some((exception) => exception.check === check)) return say(`${quoted} is listed twice.`);
    const reason = typeof item.reason === "string" ? item.reason.trim() : "";
    if (!reason) return say(`Say why ${quoted} is approved as an exception.`);
    if (reason.length > REASON_MAX) return say(`Keep the reason for ${quoted} to ${REASON_MAX} characters at most.`);
    const problem = untilProblem(item.until, today);
    if (problem) return say(`For ${quoted}: ${problem}`);
    out.push({ check, reason, until: item.until as string });
  }
  return out;
}

/** What's wrong with an exception's last day, or null. It's a real date, after today, and no more than a year away. */
function untilProblem(until: unknown, today: string): string | null {
  if (!until) return "Pick the last day this exception holds.";
  if (!isCalendarDate(until)) return "That isn't a date. Pick the last day this exception holds.";
  if ((until as string) <= today) return "Pick a day after today.";
  if ((until as string) > dayAfter(today, EXCEPTION_MAX_DAYS)) return "Pick a day no more than a year away. An exception has to be looked at again at least once a year.";
  return null;
}

/**
 * Renews an approved exception on signed work: a new last day, added later and chained onto the seal. What was
 * signed doesn't change. Only someone the policy lets sign this receipt can renew it, and only until it's withdrawn.
 */
export function renewException(db: DatabaseSync, id: string, input: { by?: unknown; until?: unknown; check?: unknown }): Addendum {
  return inTransaction(db, () => {
    const row = getReceipt(db, id);
    if (!row) throw new Refused(404, "There's no receipt with that id.");
    if (row.state !== "stamped") throw new Refused(409, "Only signed work has an approved exception to renew.");
    if (listAddenda(db, id).some((addendum) => addendum.field === "withdrawal")) throw new Refused(409, "This work was withdrawn, so its exception can't be renewed.");
    const receipt = read(db, row);
    const today = todayOn(db);
    const all = exceptionsOf(receipt, today);
    if (!all.length) throw new Refused(409, "This receipt has no approved exception to renew.");
    // Which one: the check it's on. With only one, it can go unsaid.
    const named = typeof input.check === "string" ? input.check : undefined;
    const exception = named === undefined ? (all.length === 1 ? all[0] : null) : (all.find((one) => one.check === named) ?? null);
    if (!exception) {
      const message = named === undefined ? "Say which check's exception to renew." : `\u201c${named}\u201d has no approved exception to renew.`;
      throw new Refused(422, message, { check: message });
    }
    const by = text(input.by);
    const errors: Record<string, string> = {};
    const people = listPeople(db);
    if (!people.some((person) => person.name === by)) errors.by = "Pick who is renewing it from your list of people.";
    else {
      const problem = signingProblem(receipt, by, people, activePreset(db));
      if (problem) errors.by = `Only someone who could sign this can renew its exception. ${problem}`;
    }
    const problem = untilProblem(input.until, today);
    if (problem) errors.until = problem;
    else if (exception.current && exception.until && (input.until as string) <= exception.until) errors.until = "Pick a day after the one it already holds until.";
    if (Object.keys(errors).length) throw new Refused(422, Object.values(errors)[0], errors);
    const addendum = chainOn(db, row, "exception_renewed", { until: input.until as string, check: exception.check, private: false }, by);
    logEvent(db, { receipt_id: id, at: addendum.at, actor: by, type: "exception_renewed", detail: {
        until: input.until,
        ran_out: !exception.current,
        check: exception.check,
      },
    });
    return addendum;
  });
}

/** One more record on the chain that follows a seal. Dated here, so nobody can backdate it. */
function chainOn(db: DatabaseSync, row: Row, field: Addendum["field"], value: Addendum["value"], by: string): Addendum {
  const id = row.doc.id;
  const addenda = listAddenda(db, id);
  const previous = addenda.at(-1)?.hash ?? (row.doc.stamp as { digest: string }).digest;
  const at = nowOn(db);
  const salt = freshSalt();
  const body: Omit<Addendum, "hash"> = { field, value, by, at };
  const addendum: Addendum = { ...body, hash: addendumHash(previous, salt, body) };
  appendAddendum(db, id, addenda.length, addendum);
  putSalts(db, id, { [`addenda/${addenda.length}`]: salt });
  return addendum;
}

/**
 * Attaches evidence to a check on open work: a file kept on the desk, or a link. A check an agent claimed reads as
 * verified once evidence is attached. Signed work doesn't change, so its checks take no new evidence.
 */
export function attachEvidence(db: DatabaseSync, id: string, input: { check?: unknown; name?: unknown; base64?: unknown; url?: unknown; by?: unknown; private?: unknown }, agent?: string): Receipt {
  const row = openRow(db, id);
  const checks = isGap(row.doc.checks) ? [] : row.doc.checks;
  const index = typeof input.check === "number" ? input.check : checks.findIndex((check) => check.name === input.check);
  const check = checks[index];
  if (!check) throw new Refused(404, "That check isn't on this receipt.");
  const by = agent ?? text(input.by);
  if (!agent && !listPeople(db).some((person) => person.name === by)) throw new Refused(422, "Pick who is attaching this from your list of people.", { by: "Pick who is attaching this from your list of people." });
  if (agent && check.by !== agent) throw new Refused(409, `${agent} can only attach evidence to checks it ran.`);
  if ((check.evidence?.length ?? 0) >= 10) throw new Refused(409, "That check already has ten pieces of evidence.");
  const at = nowOn(db);
  // Private unless the person attaching it says otherwise. An agent's evidence is always private.
  const hidden = agent ? true : input.private !== false;
  let evidence: Evidence;
  if (typeof input.url === "string" && input.url) {
    if (!isWebAddress(input.url)) throw new Refused(422, "Use a full web address, starting with http or https.");
    evidence = { url: input.url, ...(text(input.name) ? { name: text(input.name).slice(0, 120) } : {}), by, at, private: hidden };
  } else {
    const kept = storeFile(db, { name: input.name, base64: input.base64, media_type: "application/octet-stream" });
    evidence = { ...(kept.name ? { name: kept.name } : {}), sha256: kept.sha256, size: kept.size, by, at, private: hidden };
  }
  const doc: Stored = { ...row.doc, checks: checks.map((each, i) => (i === index ? { ...each, evidence: [...(each.evidence ?? []), evidence] } : each)) };
  return inTransaction(db, () => {
    if (!updateReceipt(db, id, "open", doc, row.version)) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
    logEvent(db, { receipt_id: id, at, actor: by, type: "evidence_attached", detail: { check: check.name, claimed: !!check.claimed, kind: evidence.url ? "link" : "file", private: hidden } });
    return project(doc, "open", activePreset(db));
  });
}

/**
 * Shows a piece of evidence on the verify link, or makes it private again. Only the person who attached it can, and
 * only while the work is open: once signed, the choice is sealed with everything else. An AI agent's evidence stays private.
 */
export function setEvidencePrivacy(db: DatabaseSync, id: string, input: { check?: unknown; piece?: unknown; private?: unknown; by?: unknown }): Receipt {
  const row = openRow(db, id);
  const checks = isGap(row.doc.checks) ? [] : row.doc.checks;
  const check = typeof input.check === "number" ? checks[input.check] : undefined;
  const piece = check && typeof input.piece === "number" ? check.evidence?.[input.piece] : undefined;
  if (!check || !piece) throw new Refused(404, "That evidence isn't on this receipt.");
  if (typeof input.private !== "boolean") throw new Refused(422, "Say whether the evidence is private.");
  if (!listPeople(db).some((person) => person.name === piece.by)) throw new Refused(409, "An AI agent attached this evidence, so it stays private.");
  const by = text(input.by);
  if (by !== piece.by) throw new Refused(403, `Only ${piece.by}, who attached it, can change who sees it.`);
  const at = nowOn(db);
  const doc: Stored = {
    ...row.doc,
    checks: checks.map((each, i) => (i === input.check ? { ...each, evidence: (each.evidence ?? []).map((one, j) => (j === input.piece ? { ...one, private: input.private as boolean } : one)) } : each)),
  };
  return inTransaction(db, () => {
    if (!updateReceipt(db, id, "open", doc, row.version)) throw new Refused(409, "Someone else changed this receipt while you were working. Reload to see their changes.");
    logEvent(db, { receipt_id: id, at, actor: by, type: input.private ? "evidence_hidden" : "evidence_shown", detail: { check: check.name } });
    return project(doc, "open", activePreset(db));
  });
}

/** Inkfast's own note that a source file changed after signing. Chained onto the seal; what was signed doesn't change. */
export function addSourceChange(db: DatabaseSync, id: string, value: SourceChange) {
  return inTransaction(db, () => {
    const row = getReceipt(db, id);
    if (!row || row.state !== "stamped") throw new Refused(409, "Only signed receipts get this note.");
    const addendum = chainOn(db, row, "source_changed", value, "Receipts");
    logEvent(db, { receipt_id: id, at: addendum.at, type: "source_changed", detail: { source: value.source, title: value.private ? null : value.title, gone: value.now === null, ...(value.link ? { link: true } : {}) } });
    return addendum;
  });
}

/** Adds an outcome, part of a cost or an update after signing. None of it can change what was signed, so it chains onto the seal. */
export function addAfterSigning(db: DatabaseSync, id: string, input: { field?: unknown; value?: unknown; by?: unknown }): Addendum {
  return inTransaction(db, () => {
    const row = getReceipt(db, id);
    if (!row) throw new Refused(404, "There's no receipt with that id.");
    if (row.state !== "stamped") throw new Refused(409, "Only signed receipts take additions. Change the receipt itself instead.");
    if (listAddenda(db, id).some((addendum) => addendum.field === "withdrawal")) throw new Refused(409, "This work was withdrawn, so nothing more can be added to it.");
    const field = input.field;
    if (field !== "outcome" && field !== "cost" && field !== "update") throw new Refused(422, "Only an outcome, a cost or an update can be added after signing.", { field: "Only an outcome, a cost or an update can be added after signing." });
    const by = text(input.by);
    if (!listPeople(db).some((p) => p.name === by)) throw new Refused(422, "Pick who is adding this from your list of people.", { by: "Pick who is adding this from your list of people." });

    const problems: Record<string, string> = {};
    let clean: Outcome | Cost | Update;
    if (field === "update") {
      const typed = (input.value ?? {}) as Update;
      if (!text(typed.text)) problems.value = "Say what's happened since.";
      clean = { text: text(typed.text), private: !!typed.private };
    } else if (field === "outcome") {
      const already = (row.doc.outcome && !isGap(row.doc.outcome)) || listAddenda(db, id).some((addendum) => addendum.field === "outcome");
      if (already) throw new Refused(422, "This receipt already has an outcome, and it doesn't change. Add an update to say what's happened since.", { value: "This receipt already has an outcome, and it doesn't change. Add an update to say what's happened since." });
      const outcome = readOutcome(input.value, problems, "value");
      if (!outcome && !problems.value) problems.value = "Say what the work produced.";
      clean = outcome as Outcome;
    } else {
      if ("budget_usd" in ((input.value as object) ?? {})) throw new Refused(422, FORBIDDEN.budget_usd, { value: FORBIDDEN.budget_usd });
      const cost = readCost(input.value, problems);
      if (isGap(cost)) problems.value ??= "Fill in at least one part of the cost.";
      else {
        // What was signed doesn't change, and neither does what's been added since. Only a blank part can fill in.
        const known = costOf(withAddenda(db, row) as Receipt);
        if (COST_PARTS.some((part) => cost[part] !== undefined && known?.[part] !== undefined)) problems.value = "That part of the cost is already on the receipt, so it can't change. You can add only what was blank.";
      }
      clean = cost as Cost;
    }
    const firstProblem = Object.values(problems)[0];
    if (firstProblem) throw new Refused(422, firstProblem, { value: firstProblem });

    const addendum = chainOn(db, row, field, clean, by);
    logEvent(db, { receipt_id: id, at: addendum.at, actor: by, type: "added_after_signing", detail: { field } });
    return addendum;
  });
}

/**
 * Marks a signed receipt's next step done, or undoes that. Only a person on the desk's list can: an AI agent can say
 * the work is done in a draft, and a person marks it. The mark chains onto the seal, dated and named, so what was
 * signed doesn't change. The last mark counts, and marking it the way it already is changes nothing, so it's refused.
 */
export function markNextStep(db: DatabaseSync, id: string, input: { done?: unknown; by?: unknown }): Addendum {
  return inTransaction(db, () => {
    const row = getReceipt(db, id);
    if (!row) throw new Refused(404, "There's no receipt with that id.");
    if (row.state !== "stamped") throw new Refused(409, "Only signed work has a next step to mark done.");
    const addenda = listAddenda(db, id);
    if (addenda.some((addendum) => addendum.field === "withdrawal")) throw new Refused(409, "This work was withdrawn, so its next step isn't in force any more.");
    if (!isStep(row.doc.next)) throw new Refused(409, "This receipt has no next step to mark done.");
    if (typeof input.done !== "boolean") throw new Refused(422, "Say whether the next step is done.");
    const by = text(input.by);
    if (by && db.prepare("SELECT 1 FROM agents WHERE name = ?").get(by)) {
      const message = "Only a person at the desk can mark a next step done. An AI agent can say so in a draft, and a person marks it.";
      throw new Refused(403, message, { by: message });
    }
    if (!listPeople(db).some((person) => person.name === by)) throw new Refused(422, "Pick who is marking it from your list of people.", { by: "Pick who is marking it from your list of people." });
    const done = !!nextStepDone({ addenda });
    if (input.done === done) throw new Refused(409, done ? "This next step is already marked done." : "This next step isn't marked done, so there's nothing to undo.");
    const addendum = chainOn(db, row, "next_step", { done: input.done, private: false }, by);
    logEvent(db, { receipt_id: id, at: addendum.at, actor: by, type: input.done ? "next_step_done" : "next_step_undone", detail: {} });
    return addendum;
  });
}

/** Changes the policy for every open receipt. Stamped receipts keep the tier they were signed under. */
export function choosePolicy(db: DatabaseSync, presetId: unknown, actor?: string) {
  if (presetId !== "light" && presetId !== "standard" && presetId !== "strict") throw new Refused(422, "Pick Light, Standard or Strict.");
  const from = activePreset(db).id;
  if (from === presetId) return;
  inTransaction(db, () => {
    setSetting(db, "active_policy", presetId);
    logEvent(db, { at: nowOn(db), actor, type: "policy_changed", detail: { from, to: presetId } });
  });
}
