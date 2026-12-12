import { isNetworkPath, looksLikePath } from "./local-path";
import { isModelHost } from "./model-origin";
import type { ModelHost } from "./types";

// What an AI agent sends to file a draft, checked against spec/agent-draft-v0.2.json by hand, so nothing it
// says can reach the desk unread. Pure: no storage, no network. The engine then checks the draft as it checks
// any receipt. Nothing here can set a tier, a status, a signature or a stamp.

export type AgentSource = { title: string; url?: string; path?: string; private?: boolean };
export type AgentEvidence = { name?: string; text?: string; url?: string };
export type AgentCheck = { name: string; result: "passed" | "failed" | "not_run" | "not_applicable"; note?: string; evidence?: AgentEvidence };
export type AgentAccountInput = { given?: string[]; inferred?: string[]; changed?: string[] };
export type AgentDraft = {
  agent?: string;
  title: string;
  asked: string;
  summary?: string;
  kind?: string;
  team?: string;
  asked_by?: string;
  model?: string;
  /** Who provides the model, like Anthropic or Ollama. */
  provider?: string;
  /** Where the model ran. */
  ran_in?: ModelHost;
  used_for?: string;
  work_text?: string;
  output_url?: string;
  sources?: AgentSource[];
  checks?: AgentCheck[];
  cost?: { total_usd?: number; tokens?: number; tool_fees_usd?: number; rough?: boolean };
  suggested_risk?: "low" | "medium" | "high";
  suggested_reason?: string;
  /** The receipt this work continues. It has to be on the desk. */
  parent_receipt?: string;
  /** Who or which agent the work goes to next. */
  handed_to?: string;
} & AgentAccountInput;

/** What the agent may add to a draft it filed, while nobody has signed it. */
export type AgentAddition = { sources?: AgentSource[]; checks?: AgentCheck[]; cost?: AgentDraft["cost"]; note?: string; evidence?: (AgentEvidence & { check: string })[] } & AgentAccountInput;

const LIMITS: Record<string, number> = {
  agent: 60,
  title: 120,
  asked: 2000,
  summary: 2000,
  kind: 60,
  team: 80,
  asked_by: 120,
  model: 120,
  provider: 120,
  used_for: 300,
  work_text: 200000,
  output_url: 2000,
  suggested_reason: 500,
  note: 1000,
  parent_receipt: 64,
  handed_to: 120,
};

type Problems = string[];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function text(raw: Record<string, unknown>, key: string, problems: Problems, required = false): string | undefined {
  const value = raw[key];
  if (value === undefined || value === null) {
    if (required) problems.push(`${key} is required.`);
    return undefined;
  }
  if (typeof value !== "string") {
    problems.push(`${key} must be text.`);
    return undefined;
  }
  // Control characters other than line breaks and tabs have no place in a receipt.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    problems.push(`${key} holds control characters.`);
    return undefined;
  }
  const clean = value.trim();
  if (required && !clean) problems.push(`${key} can't be blank.`);
  if (clean.length > LIMITS[key]) problems.push(`${key} is longer than ${LIMITS[key]} characters.`);
  return clean || undefined;
}

function only(raw: Record<string, unknown>, allowed: string[], where: string, problems: Problems) {
  for (const key of Object.keys(raw)) if (!allowed.includes(key)) problems.push(`${where}${key} isn't part of a draft. Leave it out.`);
}

function sourcesOf(raw: unknown, problems: Problems): AgentSource[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 30) {
    problems.push("sources must be a list of at most 30.");
    return undefined;
  }
  return raw.flatMap((item, index) => {
    if (!isObject(item)) {
      problems.push(`sources[${index}] must be an object.`);
      return [];
    }
    only(item, ["title", "url", "path", "private"], `sources[${index}].`, problems);
    if (item.path !== undefined && (typeof item.path !== "string" || item.path.length > 1000 || !looksLikePath(item.path))) problems.push(`sources[${index}].path must be a full path to a file on this computer.`);
    else if (typeof item.path === "string" && isNetworkPath(item.path))
      problems.push(`sources[${index}].path is a file on another computer, a network share. An agent can't name one, because opening it would send this computer's sign-in to that computer. Copy the file to this computer and name that path, or leave the path out.`);
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title || title.length > 300) problems.push(`sources[${index}].title must be 1 to 300 characters.`);
    if (item.url !== undefined && (typeof item.url !== "string" || item.url.length > 2000)) problems.push(`sources[${index}].url must be text of at most 2000 characters.`);
    if (item.private !== undefined && typeof item.private !== "boolean") problems.push(`sources[${index}].private must be true or false.`);
    return [{ title, ...(typeof item.url === "string" && item.url ? { url: item.url.trim() } : {}), ...(typeof item.path === "string" && item.path ? { path: item.path.trim() } : {}), ...(item.private === true ? { private: true } : {}) }];
  });
}

function checksOf(raw: unknown, problems: Problems): AgentCheck[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 30) {
    problems.push("checks must be a list of at most 30.");
    return undefined;
  }
  return raw.flatMap((item, index) => {
    if (!isObject(item)) {
      problems.push(`checks[${index}] must be an object.`);
      return [];
    }
    only(item, ["name", "result", "note", "evidence"], `checks[${index}].`, problems);
    const evidence = item.evidence === undefined ? undefined : evidenceOf(item.evidence, `checks[${index}].evidence`, problems);
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || name.length > 300) problems.push(`checks[${index}].name must be 1 to 300 characters.`);
    if (item.result !== "passed" && item.result !== "failed" && item.result !== "not_run" && item.result !== "not_applicable") problems.push(`checks[${index}].result must be passed, failed, not_run or not_applicable.`);
    if (item.note !== undefined && (typeof item.note !== "string" || item.note.length > 1000)) problems.push(`checks[${index}].note must be text of at most 1000 characters.`);
    return [{ name, result: item.result as AgentCheck["result"], ...(typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {}), ...(evidence ? { evidence } : {}) }];
  });
}

/** Evidence behind a check: the output as text, or a link. One or the other is needed. */
function evidenceOf(raw: unknown, where: string, problems: Problems): AgentEvidence | undefined {
  if (!isObject(raw)) {
    problems.push(`${where} must be an object.`);
    return undefined;
  }
  only(raw, ["name", "text", "url", ...(where === "evidence" ? ["check"] : [])], `${where}.`, problems);
  const out: AgentEvidence = {};
  if (raw.name !== undefined) {
    if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 120) problems.push(`${where}.name must be 1 to 120 characters.`);
    else out.name = raw.name.trim();
  }
  if (raw.text !== undefined) {
    if (typeof raw.text !== "string" || !raw.text || raw.text.length > 200000) problems.push(`${where}.text must be text of at most 200000 characters.`);
    else out.text = raw.text;
  }
  if (raw.url !== undefined) {
    if (typeof raw.url !== "string" || raw.url.length > 2000 || !/^https?:\/\/\S+$/i.test(raw.url)) problems.push(`${where}.url must be a full http or https address.`);
    else out.url = raw.url;
  }
  if (out.text === undefined && out.url === undefined) problems.push(`${where} needs text or a url.`);
  return out;
}

/** What the agent was given, inferred and changed: short lists, each line its own statement. */
function accountOf(raw: Record<string, unknown>, problems: Problems): AgentAccountInput {
  const out: AgentAccountInput = {};
  for (const key of ["given", "inferred", "changed"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.length > 30 || value.some((line) => typeof line !== "string" || !line.trim() || line.length > 500)) problems.push(`${key} must be a list of at most 30 lines, each 1 to 500 characters.`);
    else out[key] = value.map((line: string) => line.trim());
  }
  return out;
}

function costOf(raw: unknown, problems: Problems): AgentDraft["cost"] | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    problems.push("cost must be an object.");
    return undefined;
  }
  only(raw, ["total_usd", "tokens", "tool_fees_usd", "rough"], "cost.", problems);
  const out: NonNullable<AgentDraft["cost"]> = {};
  for (const [key, max] of [["total_usd", 1e6], ["tool_fees_usd", 1e6], ["tokens", 1e12]] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max || (key === "tokens" && !Number.isInteger(value))) problems.push(`cost.${key} must be a number from 0 to ${max}${key === "tokens" ? ", whole" : ""}.`);
    else out[key] = value;
  }
  if (raw.rough !== undefined && typeof raw.rough !== "boolean") problems.push("cost.rough must be true or false.");
  if (raw.rough === true) out.rough = true;
  return out;
}

export type Read<T> = { ok: true; value: T } | { ok: false; problems: string[] };

/** Reads a draft from an agent. Any problem means nothing is filed, and every problem is named. */
export function readAgentDraft(raw: unknown, fromFile = false): Read<AgentDraft> {
  const problems: Problems = [];
  if (!isObject(raw)) return { ok: false, problems: ["A draft must be a JSON object."] };
  const keys = ["title", "asked", "summary", "kind", "team", "asked_by", "model", "provider", "ran_in", "used_for", "work_text", "output_url", "sources", "checks", "cost", "suggested_risk", "suggested_reason", "given", "inferred", "changed", "parent_receipt", "handed_to", ...(fromFile ? ["agent"] : [])];
  only(raw, keys, "", problems);
  const draft: AgentDraft = {
    title: text(raw, "title", problems, true) ?? "",
    asked: text(raw, "asked", problems, true) ?? "",
  };
  for (const key of ["agent", "summary", "kind", "team", "asked_by", "model", "provider", "used_for", "work_text", "output_url", "suggested_reason", "parent_receipt", "handed_to"] as const) {
    if (key === "agent" && !fromFile) continue;
    const value = text(raw, key, problems, key === "agent");
    if (value !== undefined) draft[key] = value;
  }
  if (draft.output_url && !/^https?:\/\/[^\s]+$/i.test(draft.output_url)) problems.push("output_url must be a full http or https address.");
  if (draft.parent_receipt !== undefined && !/^[a-z0-9][a-z0-9-]{1,63}$/.test(draft.parent_receipt)) problems.push("parent_receipt must be a receipt id, like r-1032.");
  if (typeof raw.handed_to === "string" && !raw.handed_to.trim()) problems.push("handed_to can't be blank. Leave it out if the work goes to nobody next.");
  const sources = sourcesOf(raw.sources, problems);
  const checks = checksOf(raw.checks, problems);
  const cost = costOf(raw.cost, problems);
  if (sources) draft.sources = sources;
  if (checks) draft.checks = checks;
  Object.assign(draft, accountOf(raw, problems));
  if (cost && Object.keys(cost).length) draft.cost = cost;
  if (raw.ran_in !== undefined) {
    if (!isModelHost(raw.ran_in)) problems.push("ran_in must be provider_cloud, this_computer or unknown.");
    else draft.ran_in = raw.ran_in;
  }
  if (raw.suggested_risk !== undefined) {
    if (raw.suggested_risk !== "low" && raw.suggested_risk !== "medium" && raw.suggested_risk !== "high") problems.push("suggested_risk must be low, medium or high.");
    else draft.suggested_risk = raw.suggested_risk;
  }
  return problems.length ? { ok: false, problems } : { ok: true, value: draft };
}

/** Reads what an agent wants to add to its own draft. */
export function readAgentAddition(raw: unknown): Read<AgentAddition> {
  const problems: Problems = [];
  if (!isObject(raw)) return { ok: false, problems: ["An addition must be a JSON object."] };
  only(raw, ["sources", "checks", "cost", "note", "evidence", "given", "inferred", "changed"], "", problems);
  const account = accountOf(raw, problems);
  let evidence: AgentAddition["evidence"];
  if (raw.evidence !== undefined) {
    if (!Array.isArray(raw.evidence) || raw.evidence.length > 10) problems.push("evidence must be a list of at most 10.");
    else
      evidence = raw.evidence.flatMap((item: unknown) => {
        const read = evidenceOf(item, "evidence", problems);
        const check = isObject(item) && typeof item.check === "string" ? item.check.trim() : "";
        if (!check) problems.push("Each piece of evidence names the check it backs, in check.");
        return read && check ? [{ ...read, check }] : [];
      });
  }
  const sources = sourcesOf(raw.sources, problems);
  const checks = checksOf(raw.checks, problems);
  const cost = costOf(raw.cost, problems);
  const note = text(raw, "note", problems);
  const accountLines = (account.given?.length ?? 0) + (account.inferred?.length ?? 0) + (account.changed?.length ?? 0);
  if (!sources?.length && !checks?.length && !(cost && Object.keys(cost).length) && !note && !evidence?.length && !accountLines && !problems.length) problems.push("Add at least one source, check, piece of evidence, part of the cost, note, or line of what you were given, inferred or changed.");
  if (problems.length) return { ok: false, problems };
  return { ok: true, value: { ...(sources?.length ? { sources } : {}), ...(checks?.length ? { checks } : {}), ...(cost && Object.keys(cost).length ? { cost } : {}), ...(note ? { note } : {}), ...(evidence?.length ? { evidence } : {}), ...account } };
}

/** An agent's name as it introduced itself, made safe to show and store. */
export function agentName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const known: Record<string, string> = { "claude-ai": "Claude desktop", "claude-code": "Claude Code", codex: "Codex", "codex-mcp-client": "Codex" };
  const trimmed = raw.trim();
  const named = known[trimmed.toLowerCase()] ?? trimmed;
  const clean = named.replace(/[^\p{L}\p{N} ._()-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 60);
  return clean || null;
}
