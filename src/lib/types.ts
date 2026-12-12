import type { BroughtFile, CellProblem, Origin, SpendFacts } from "./rescue-import";

export type Gap = { missing: true; reason: string };
export type TierLevel = "low" | "medium" | "high";
export type Status = "recorded" | "waiting" | "needs_fix" | "stamped" | "withdrawn";

export type Person = { name: string; role?: string };
/** Where a model ran: in its provider's cloud, on the desk's own computer, or nobody knows. */
export type ModelHost = "provider_cloud" | "this_computer" | "unknown";
/** A tool that made the work. provider and ran_in are its model's origin, sealed with it (spec v0.5). */
export type Tool = { tool: string; model?: string; provider?: string; ran_in?: ModelHost; used_for?: string };
export type SourceFile = { sha256: string; name?: string; media_type?: string; size: number };
/** A source that is a file on the desk's own computer. Fingerprinted at signing; the path never reaches a verify link. */
/** A source that is a file. not_read: it is on another computer, and the signer chose not to open it over the network. */
export type LocalFile = { path: string; sha256?: string; size?: number; at?: string; missing?: true; too_big?: true; not_read?: true };
export type Source = { title: string; url?: string; file?: SourceFile; local?: LocalFile; checked: boolean; checked_by?: string; private: boolean; /** Only on a verify page: this was a file on the company's computer, fingerprinted when signed. */ on_computer?: true; /** Only on a verify page: a file on another computer, signed without being opened, so it has no fingerprint. */ on_network?: true };
/**
 * Added later by Inkfast: a source changed after signing. A file on this computer is watched; a web link changes
 * only when a person presses "Check this link now" and the page differs from its last check, named in link.
 */
export type SourceChange = { source: number; title: string; now: string | null; private: false; link?: { last_checked: string } };
/** Set by policy. raised_by names the AI agent whose stated risk raised it above the kind's level; nothing can lower it. */
export type RiskTier = { level: TierLevel; set_by: "policy"; policy: string; rule: string; raised_by?: string };
/** Something behind a check: a file kept on the desk (by its fingerprint) or a link, and who attached it, when. */
/**
 * What stands behind a check. Private by default: a verify link shows only that it's there, who attached it and when.
 * Evidence attached before the private switch has no `private` field, and shows as it was signed.
 */
export type Evidence = { name?: string; sha256?: string; size?: number; url?: string; by: string; at: string; private?: boolean };
/**
 * A check. One an AI agent reports is a claim until evidence is attached; with evidence it reads as verified.
 * Either way the result stays the agent's report, and a named person still signs.
 */
/** not_applicable: someone said this check doesn't apply. What each check shows (Pass, Fail, and so on) is worked out on read. */
export type Check = {
  name: string;
  result: "passed" | "failed" | "not_run" | "not_applicable";
  by: string;
  note?: string;
  claimed?: true;
  evidence?: Evidence[];
};
/** What an AI agent says about its own work, kept apart: what it was given, what it inferred, what it changed. */
export type AgentAccount = { given: string[]; inferred: string[]; changed: string[] };
export type Approval = {
  name: string;
  role?: string;
  at: string;
  /** Checks that were Fail or Unknown, approved anyway as exceptions. */
  exceptions?: ApprovedException[];
};
/** A check that's Fail or Unknown, approved anyway by the signer: why, and its last day. Sealed with the signature. */
export type ApprovedException = { check: string; reason: string; until: string };
/** Added later by a person: an approved exception now holds until a new last day. check: which one it renews. */
export type ExceptionRenewal = { until: string; check?: string; private: false };
/** Fill in what you know. A part that's left out is unknown. It is never zero. */
export type Cost = {
  total_usd?: number;
  tokens?: number;
  tool_fees_usd?: number;
  hours?: number;
  budget_usd?: number;
  /** Someone said these are estimates. */
  rough?: boolean;
  private: boolean;
};
/** Either part alone is enough. */
export type Outcome = { type?: "decision" | "deliverable" | "number"; summary?: string; private: boolean };
export type NextStep = { action: string; owner: string; by?: string };
/** A deliberate choice at signing: nothing happens next. It goes inside the seal. */
export type Finished = { finished: true };
export type Stamp = {
  scheme?: "salted-fields-v1";
  mark: string;
  algorithm: "sha-256";
  digest: string;
  fields?: Record<string, string>;
  stamped_at: string;
};
export type Output = { kind: "text" | "file"; sha256: string; name?: string; media_type?: string; size: number; private: boolean };
export type Withdrawal = { reason: string; by: string; at: string };
/** What a withdrawal of signed work records. Never private: everyone with the link is owed the reason. */
export type WithdrawalNote = { reason: string; private: false };
/** What's happened since. It's dated by the server and carries a name, and the seal doesn't cover it. */
export type Update = { text: string; private: boolean };
/** Added later by a person at the desk: the next step is done, or, undoing that, it isn't. Never private. */
export type NextStepMark = { done: boolean; private: false };
export type Addendum = { field: "outcome" | "cost" | "update" | "withdrawal" | "source_changed" | "exception_renewed" | "next_step"; value: Outcome | Cost | Update | WithdrawalNote | SourceChange | ExceptionRenewal | NextStepMark; by: string; at: string; hash: string };

/** The AI agent that filed a draft. It can file and add to a draft; a named person still decides and signs. */
export type FiledBy = { agent: string; via: "mcp" | "inbox"; at: string; suggested_risk?: TierLevel; suggested_reason?: string };

export type Receipt = {
  spec_version: "0.1" | "0.2" | "0.3" | "0.5";
  id: string;
  created_at: string;
  provenance: "live" | "rebuilt";
  status: Status;
  withdrawn?: Withdrawal;
  addenda?: Addendum[];
  work: {
    title: string;
    summary?: string;
    kind: string;
    team?: string;
    made_by?: Person;
    output_url?: string;
    output?: Output;
    delivered_to?: string | null;
    /** The withdrawn receipt this one replaces. Set when it's made, sealed with the rest of the work, and never on the old receipt. */
    replaces?: string;
    /** The rescue this receipt is the go or no-go for. Set when it's made, and sealed with the rest of the work. */
    decides?: string;
    /** Which way the decision went. The reason is the outcome's sentence. */
    decision?: "go" | "no_go";
    /** What the AI agent that filed this draft was asked. Sealed with the work. */
    asked?: string;
    /** Which agent filed this draft, and how. Sealed with the work. */
    filed_by?: FiledBy;
    /** What the agent was given, inferred and changed. Sealed in a part of its own, never shown on a verify link. */
    account?: AgentAccount;
    /** The receipt this work continues, as the agent that filed it said. Sealed with the work. */
    parent_receipt?: string;
    /** Who or which agent the work goes to next, as the agent that filed it said. Sealed with the work. */
    handed_to?: string;
  };
  made_with: Tool[] | Gap;
  sources: Source[] | Gap;
  risk_tier: RiskTier | Gap;
  checks: Check[] | Gap;
  approved_by: Approval | Gap | null;
  cost: Cost | Gap;
  outcome: Outcome | Gap | null;
  next: NextStep | Finished | Gap | null;
  stamp: Stamp | null;
  /** Only on a receipt rebuilt from what a stalled pilot left behind: where each part came from. */
  rebuilt?: Rebuilt;
};

/**
 * Where a rebuilt receipt came from. Everything a pilot log claimed (a tier, a signature, a check) is kept
 * here as the log's words, and never anywhere it would count.
 */
export type Rebuilt = {
  rescue: string;
  /** "records" is Larkmoor's hand-written sample trail. A real import is always "pilot_log". */
  from: "pilot_log" | "records";
  /** The line of the log this piece started on. */
  row: number | null;
  /** The date the log gives, or null if it gives none. */
  dated: string | null;
  origins: Record<string, Origin>;
  /** The pilot ran without a policy. Today's tier comes from policy on every read, and this keeps the break in sight. */
  tier_when_it_ran: Gap;
  kind: { how: "not_said" } | { word: string; how: "not_sure" | "by_name" } | { word: string; how: "matched"; by: string; at: string };
  claims: { tier?: string; status?: string; signed?: string; approved_by?: string; checks?: string; sources_checked?: string; next?: string };
  files: { name: string; folder: string; sha256: string; size: number; group: string }[];
};

export type RescueState = "draft" | "started" | "set_aside";

/** A real pilot brought in on your own desk. Its plan is worked out from its breaks on every read. */
export type RescueRecord = {
  id: string;
  created_at: string;
  brought_in_by: string;
  pilot: { name: string; purpose?: string; team?: string; lead: string; budget_usd?: number };
  log: null | { name: string; sha256: string; size: number; rows: number };
  spend: null | (SpendFacts & { sha256: string; size: number });
  files: BroughtFile[];
  kinds: { word: string; rows: number; by_name: string | null; chosen: string }[];
  date_order: "mdy" | "dmy";
  unused: { column: string; why: string }[];
  problems: CellProblem[];
  skipped: CellProblem[];
  receipts: string[];
  started?: { by: string; at: string; week1: string };
  owners?: string[];
  set_aside?: { reason: string; by: string; at: string };
  /** Earlier times this pilot was brought in, oldest first. Their rebuilt receipts are kept, and no longer the rescue's own. */
  again?: { at: string; by: string; receipts: string[]; log: string | null }[];
};

/** What a verify link is allowed to show. Private values are gone, not hidden. */
export type PublicReceipt = Omit<Receipt, "cost" | "outcome" | "sources" | "addenda"> & {
  sources: Source[] | Gap;
  cost: Cost | Gap | null;
  outcome: Outcome | Gap | null;
  addenda?: (Addendum | Omit<Addendum, "value">)[];
  redacted: { sources: number; sources_checked: number; cost: boolean; outcome: boolean; output: boolean; asked?: boolean; account?: boolean; /** Pieces of private evidence: shown as attached, never what they are. */ evidence?: number };
};

export type PlainEntry = {
  summary?: string;
  tier?: string;
  checks?: string[];
  outcome?: string;
  next?: string;
};

export type FieldKey =
  | "work"
  | "made_with"
  | "sources"
  | "risk_tier"
  | "checks"
  | "approved_by"
  | "cost"
  | "outcome"
  | "next"
  | "stamp";

export type TierRule = { rule: string; signature: "none" | "anyone" | "maker" | "other" | "named"; sources_checked: boolean };
export type Preset = {
  id: "light" | "standard" | "strict";
  name: string;
  summary: string;
  stall_days: number;
  spend_budget_usd: number;
  tiers: Record<TierLevel, TierRule>;
  kinds: Record<string, TierLevel>;
};

export type RescueFacts = {
  pilot: { name: string; purpose: string; team: string; started: string; last_activity: string; days_quiet: number; spend_usd: number; budget_usd: number; imported: { documents: number; prompts: number; outputs: number; invoices: number }; verdict: string; because: string };
  break_points: { id: string; field: string; week: number; gap: string; what_happened: string; fix: string; receipt: string }[];
  plan: { week: number; dates: string; goal: string; detail: string; owner: string; done_when: string }[];
  next: NextStep & { by: string };
};

export const isGap = (value: unknown): value is Gap =>
  typeof value === "object" && value !== null && "missing" in value;

export const isFinished = (value: unknown): value is Finished => typeof value === "object" && value !== null && (value as Finished).finished === true;

/** A real next step, with an action and an owner. Not a gap, not "finished", and not nothing. */
export const isStep = (value: unknown): value is NextStep => typeof value === "object" && value !== null && "action" in value;

/** Signed, and later taken back. What was signed stays as it was, so the status stays stamped too. */
export const withdrawnAfterSigning = (receipt: { status: Status; withdrawn?: Withdrawal }) => receipt.status === "stamped" && !!receipt.withdrawn;

/**
 * Who marked a signed receipt's next step done, and when, or null if it isn't done. The last mark on the chain
 * counts, so an undo after a mark means not done. Marks are never private, so a verify link reads them too.
 */
export function nextStepDone(receipt: { addenda?: (Addendum | Omit<Addendum, "value">)[] }): { by: string; at: string } | null {
  const last = (receipt.addenda ?? []).filter((addendum): addendum is Addendum => addendum.field === "next_step" && "value" in addendum).at(-1);
  return last && (last.value as NextStepMark).done ? { by: last.by, at: last.at } : null;
}

/** Whether verify links are open on the network right now, and how they were opened. */
export type ShareState =
  | { on: false }
  /** Opened from Setup, so Setup can close it. */
  | { on: true; how: "setup"; url: string; since: string }
  /** Opened by starting Inkfast with --share. It stays open until Inkfast is closed. */
  | { on: true; how: "start"; url: string };
