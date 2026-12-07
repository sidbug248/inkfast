// What happened on the desk, one plain sentence at a time, read from the desk's own log. The log can't be
// changed or deleted, and nothing here writes to it. Events never hold a private value, so neither do these.
import { countWord, dateOnly, plural } from "./format";
import { kinds, presetById } from "./policies";

export type LoggedEvent = { seq: number; receipt_id: string | null; at: string; actor: string | null; type: string; detail: unknown };

/** What a sentence needs to know about the receipts and rescues it names. */
export type Names = {
  receipts: Map<string, { title: string; rebuilt: boolean; decision?: boolean; test?: boolean }>;
  rescues: Map<string, string>;
};

export type HistoryLine = { seq: number; at: string; who: string | null; group: Group; text: string; link?: { href: string; label: string }; test?: true };

export type HistoryDay = { day: string; lines: (HistoryLine & { time: string })[] };

/** The kinds of thing History can be filtered to. Every event type belongs to exactly one. */
export const GROUPS = [
  { id: "made", label: "Made or changed" },
  { id: "signed", label: "Signed" },
  { id: "withdrawn", label: "Withdrawn" },
  { id: "added", label: "Added after signing" },
  { id: "rescue", label: "Pilot rescue" },
  { id: "people", label: "People, agents and company" },
  { id: "settings", label: "Policy, sharing and backups" },
] as const;
export type Group = (typeof GROUPS)[number]["id"];

const GROUP_OF: Record<string, Group> = {
  made: "made",
  edited: "made",
  kind_changed: "made",
  name_fixed: "made",
  stamped: "signed",
  withdrawn: "withdrawn",
  withdrawn_after_signing: "withdrawn",
  added_after_signing: "added",
  source_changed: "added",
  exception_renewed: "added",
  next_step_done: "added",
  next_step_undone: "added",
  link_checked: "added",
  pdf_stamped: "added",
  evidence_attached: "made",
  evidence_shown: "made",
  evidence_hidden: "made",
  rebuilt: "rescue",
  rescue_brought_in: "rescue",
  rescue_brought_in_again: "rescue",
  rescue_started: "rescue",
  rescue_owner_changed: "rescue",
  rescue_set_aside: "rescue",
  company_saved: "people",
  person_saved: "people",
  person_changed: "people",
  person_left: "people",
  person_back: "people",
  agent_connected: "people",
  agent_on: "people",
  agent_off: "people",
  policy_changed: "settings",
  sharing_on: "settings",
  sharing_off: "settings",
  desk_restored: "settings",
};

export const groupOf = (type: string): Group => GROUP_OF[type] ?? "settings";
export const isGroup = (value: unknown): value is Group => GROUPS.some((group) => group.id === value);

const kindName = (id: unknown) => (kinds.find((kind) => kind.id === id)?.label ?? "Not sure yet").toLowerCase();
const policyName = (id: unknown) => presetById(String(id)).name;
const reason = (value: unknown) => {
  const words = String(value ?? "").trim();
  return words ? ` Their reason: ${words}${/[.!?]$/.test(words) ? "" : "."}` : "";
};
const quoted = (title: string) => `“${title}”`;

/** The checks a signer approved as exceptions, as a sentence to add to "signed it". */
function exceptionWords(exceptions: unknown): string {
  if (!Array.isArray(exceptions) || exceptions.length === 0) return "";
  const list = exceptions as { check: string; until: string }[];
  if (list.length === 1) return ` ${quoted(list[0].check)} was approved as an exception until ${dateOnly(list[0].until)}.`;
  return ` ${list.length} checks were approved as exceptions: ${list.map((exception) => `${quoted(exception.check)} until ${dateOnly(exception.until)}`).join(", ")}.`;
}

// Which check a renewal was for.
const onCheck = (detail: Record<string, unknown>) => (typeof detail.check === "string" ? ` for the check ${quoted(detail.check)}` : "");

type Detail = Record<string, unknown>;

/**
 * The sentence for one event. On a receipt's own page, "self" says "it" instead of repeating the title. An event
 * this version doesn't know still gets a sentence, so nothing on the log is ever left out of History.
 */
export function sentenceFor(event: LoggedEvent, names: Names, self = false): HistoryLine {
  const detail = (event.detail ?? {}) as Detail;
  const receipt = event.receipt_id ? names.receipts.get(event.receipt_id) : undefined;
  const title = receipt ? quoted(receipt.title) : "a receipt";
  const it = self ? "it" : title;
  const It = self ? "It" : title;
  const who = event.actor;
  const by = (doing: string, passive: string) => (who ? `${who} ${doing}` : passive);
  const rescueName = names.rescues.get(String(detail.rescue ?? "")) ?? String(detail.name ?? "a pilot");
  const toReceipt = event.receipt_id && !self ? { href: `/receipts/${event.receipt_id}`, label: receipt?.title ?? "the receipt" } : undefined;
  const toRescue = detail.rescue ? { href: `/rescue/${detail.rescue}`, label: `the ${rescueName} rescue` } : undefined;
  // A go or no-go's receipt belongs to its rescue, so it's found under Pilot rescue, not with ordinary work.
  const group = receipt?.decision ? "rescue" : groupOf(event.type);
  const line = (text: string, link?: HistoryLine["link"]): HistoryLine => ({ seq: event.seq, at: event.at, who, group, text, ...(link ? { link } : {}), ...(receipt?.test ? { test: true as const } : {}) });

  switch (event.type) {
    case "made":
      if (receipt?.rebuilt) return line(`${It} was made during the pilot${who ? `, by ${who}` : ""}, before it came to this desk. Inkfast rebuilt the receipt from what the pilot left behind.`, toReceipt);
      // A go or no-go is written by a person, not made with AI, so History says so.
      if (receipt?.decision) return line(`${by(`wrote ${it}`, `${It} was written`)}.${detail.replaces ? " It replaces a decision that was withdrawn." : ""}`, toReceipt);
      // An AI agent files a draft. A person still decides, so History says filed, not made.
      if (detail.agent) return line(`${detail.agent} filed ${it} as a draft, ${detail.via === "inbox" ? "through the drop folder" : "through MCP"}. It waits for a person on the desk.`, toReceipt);
      return line(`${by(`made ${it}`, `${It} was made`)}.${detail.replaces ? " It replaces work that was withdrawn." : ""}`, toReceipt);
    case "edited":
      return line(`${by(`changed ${it}`, `${It} was changed`)}.`, toReceipt);
    case "kind_changed":
      return line(
        `${It} was filed as ${kindName(detail.to)} instead of ${kindName(detail.from)}. ${detail.from_level === detail.to_level ? `Its risk tier stayed ${detail.to_level}.` : `Its risk tier went from ${detail.from_level} to ${detail.to_level}.`}`,
        toReceipt,
      );
    case "name_fixed":
      return line(`${It} names ${detail.to} now, instead of ${detail.from}, because the name was fixed before anyone signed it.`, toReceipt);
    case "stamped":
      return line(`${by(`signed ${it}`, `${It} was signed`)}.${exceptionWords(detail.exceptions)}`, toReceipt);
    case "exception_renewed":
      return line(`${by(`renewed the approved exception${onCheck(detail)} on ${it}`, `The approved exception${onCheck(detail)} on ${it} was renewed`)}, until ${dateOnly(String(detail.until))}.${detail.ran_out ? " It had run out." : ""} What was signed didn't change.`, toReceipt);
    case "next_step_done":
      return line(`${by(`marked the next step on ${it} done`, `The next step on ${it} was marked done`)}. What was signed didn't change.`, toReceipt);
    case "next_step_undone":
      return line(`${by(`said the next step on ${it} isn't done after all`, `The next step on ${it} was marked not done after all`)}. What was signed didn't change.`, toReceipt);
    case "withdrawn":
      return line(`${by(`withdrew ${it}`, `${It} was withdrawn`)} before anyone signed it.${reason(detail.reason)}`, toReceipt);
    case "withdrawn_after_signing":
      return line(`${by(`withdrew ${it}`, `${It} was withdrawn`)} after it was signed.${reason(detail.reason)}`, toReceipt);
    case "added_after_signing": {
      const what = detail.field === "outcome" ? `said how ${it} turned out` : detail.field === "cost" ? `added to the cost of ${it}` : `added an update to ${it}`;
      const passive = detail.field === "outcome" ? `How ${it} turned out was added` : detail.field === "cost" ? `More of the cost of ${it} was added` : `An update was added to ${it}`;
      return line(`${by(what, passive)}, after it was signed. What was signed didn't change.`, toReceipt);
    }
    case "source_changed":
      if (detail.link) return line(`A link check found that ${detail.title ? quoted(String(detail.title)) : "a private source"}, a web page, ${detail.gone ? "is gone" : "is different now"}, after ${it} was signed. What was signed didn't change.`, toReceipt);
      return line(`Inkfast noticed that ${detail.title ? quoted(String(detail.title)) : "a private source"}, a file on this computer, ${detail.gone ? "can't be found any more" : "changed"} after ${it} was signed. What was signed didn't change.`, toReceipt);
    case "link_checked":
      return line(`${by("checked a source link", "A source link was checked")} on ${it}${detail.title ? `, ${quoted(String(detail.title))}` : ""}: it answered ${detail.status}.`, toReceipt);
    case "evidence_attached":
      return line(`${by("attached evidence", "Evidence was attached")} to the check ${quoted(String(detail.check))} on ${it}.${detail.claimed ? " What an AI agent claimed now has something behind it." : ""}${detail.private === false ? " Anyone with the verify link can see its name." : ""}`, toReceipt);
    case "evidence_shown":
      return line(`${by("made evidence public", "Evidence was made public")} on the check ${quoted(String(detail.check))} on ${it}. Anyone with the verify link can see its name.`, toReceipt);
    case "evidence_hidden":
      return line(`${by("made evidence private again", "Evidence was made private again")} on the check ${quoted(String(detail.check))} on ${it}. The verify link only says it's attached.`, toReceipt);
    case "pdf_stamped":
      return line(`${by(`stamped ${it} onto a PDF`, `${It} was stamped onto a PDF`)}, ${detail.name}. Only the stamped copy's fingerprint was kept.`, toReceipt);
    case "rebuilt":
      return line(`Inkfast rebuilt ${it} from the ${rescueName} pilot's log${typeof detail.row === "number" ? `, row ${detail.row}` : ""}.`, toReceipt ?? toRescue);
    case "rescue_brought_in":
    case "rescue_brought_in_again": {
      const pieces = Number(detail.pieces ?? 0);
      const files = Number(detail.files ?? 0);
      const again = event.type === "rescue_brought_in_again" ? " again" : "";
      return line(`${by(`brought in the ${rescueName} pilot${again}`, `The ${rescueName} pilot was brought in${again}`)}: ${pieces} ${plural(pieces, "piece", "pieces")} of work and ${files} ${plural(files, "file", "files")}.`, toRescue);
    }
    case "rescue_started":
      return line(`${by(`started the rescue of the ${rescueName} pilot`, `The rescue of the ${rescueName} pilot started`)}.${detail.week1 ? ` Week 1 starts ${dateOnly(String(detail.week1))}.` : ""}`, toRescue);
    case "rescue_owner_changed":
      return line(`Week ${detail.week} of the ${rescueName} rescue belongs to ${detail.to} now, instead of ${detail.from}.`, toRescue);
    case "rescue_set_aside":
      return line(`${by(`set aside the rescue of the ${rescueName} pilot`, `The rescue of the ${rescueName} pilot was set aside`)}.${reason(detail.reason)}`, toRescue);
    case "company_saved":
      return line("The company's name and time zone were saved.", { href: "/setup", label: "Setup" });
    case "person_saved":
      if (!detail.again) return line(`${detail.name} was added to the desk${detail.can_sign ? " as a named approver" : ""}.`);
      if (detail.signing === "became") return line(`${detail.name} is a named approver now.`);
      if (detail.signing === "stopped") return line(`${detail.name} isn't a named approver any more.`);
      return line(`${detail.name}'s details were saved again.`);
    case "person_changed": {
      if (detail.from !== detail.to) {
        const moved = Array.isArray(detail.receipts) ? detail.receipts.length : 0;
        return line(`${detail.from} is ${detail.to} now.${moved ? ` ${countWord(moved)} unsigned ${plural(moved, "receipt", "receipts")} took the new name.` : ""}`);
      }
      return line(`${detail.to}'s role was changed${detail.role ? ` to ${detail.role}` : ""}.`);
    }
    case "agent_connected":
      return line(`${detail.agent}, an AI agent, reached this desk for the first time, ${detail.via === "inbox" ? "through the drop folder" : "through MCP"}. It can file drafts until someone switches it off in Setup.`, { href: "/setup#agents-title", label: "agents in Setup" });
    case "agent_on":
      return line(`${detail.agent} was switched back on in Setup. It can file drafts again.`, { href: "/setup#agents-title", label: "agents in Setup" });
    case "agent_off":
      return line(`${detail.agent} was switched off in Setup. Drafts from it are turned away.`, { href: "/setup#agents-title", label: "agents in Setup" });
    case "person_left":
      return line(`${detail.name} was marked as no longer here. Everything they made or signed stays as it was.`);
    case "person_back":
      return line(`${detail.name} was brought back.`);
    case "policy_changed":
      return line(`${by("changed the policy", "The policy changed")} from ${policyName(detail.from)} to ${policyName(detail.to)}. Open work follows the new policy, and signed work keeps the tier it was signed under.`, { href: "/policy", label: "the policy" });
    case "sharing_on":
      return line("Sharing verify links was turned on.", { href: "/setup#sharing-title", label: "sharing in Setup" });
    case "sharing_off":
      return line("Sharing verify links was turned off.", { href: "/setup#sharing-title", label: "sharing in Setup" });
    case "desk_restored":
      return line("The desk was restored from a backup. A safety copy of the desk as it was came first.", { href: "/setup#backups-title", label: "backups in Setup" });
    default:
      return line(`Something was recorded on the desk${toReceipt ? ` about ${title}` : ""}.`, toReceipt);
  }
}

/** A person saved a second time is an update, not a new arrival, so the sentence says so. Works on the log in order. */
export function markRepeats(events: LoggedEvent[]): LoggedEvent[] {
  const seen = new Map<string, boolean>();
  return [...events]
    .sort((a, b) => a.seq - b.seq)
    .map((event) => {
      if (event.type !== "person_saved") return event;
      const name = String((event.detail as Detail | null)?.name ?? "");
      const canSign = !!(event.detail as Detail | null)?.can_sign;
      const before = seen.get(name);
      seen.set(name, canSign);
      if (before === undefined) return event;
      const signing = before === canSign ? "same" : canSign ? "became" : "stopped";
      return { ...event, detail: { ...(event.detail as Detail), again: true, signing } };
    });
}

/** Newest first. Times are compared as instants, since offsets differ, and the log's own order breaks a tie. */
export const newestFirst = (a: { at: string; seq: number }, b: { at: string; seq: number }) => Date.parse(b.at) - Date.parse(a.at) || b.seq - a.seq;

/** One cell of a downloaded sheet. A cell a spreadsheet would run as a formula starts with a quote mark instead. */
const cell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function historyCsv(lines: (HistoryLine & { day: string; time: string })[]): string {
  const rows = [["Date", "Time", "Who", "What happened", "About"], ...lines.map((line) => [line.day, line.time, line.who ?? "", `${line.test ? "Test: " : ""}${line.text}`, line.link?.label ?? ""])];
  return `${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
