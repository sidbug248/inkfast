// How a stalled pilot's spreadsheets become rebuilt receipts. Pure rules: no database, no network, no model.
// The browser and the server both run this, but only the server's result is ever kept. It reads columns,
// dates and dollars. It never reads meaning, and a value it can't read stays missing with the reason.
import { csvLine, dateOrderOf, isEmptyRow, readCsv, readDate, readDollars, readNumber, unguard, type DateOrder, type Table } from "./csv";
import { NOT_SURE } from "./policy";
import type { Gap } from "./types";

// ---- The files ----

export type FileGroup = "log" | "spend" | "document" | "prompt" | "output" | "other";
export const FILE_GROUPS: { id: FileGroup; one: string; many: string }[] = [
  { id: "document", one: "document", many: "documents" },
  { id: "prompt", one: "prompt file", many: "prompt files" },
  { id: "output", one: "output", many: "outputs" },
  { id: "spend", one: "spend file", many: "spend files" },
  { id: "log", one: "pilot log", many: "pilot logs" },
  { id: "other", one: "other file", many: "other files" },
];

/** A file the pilot left behind, as the browser saw it. The fingerprint is a SHA-256 of its contents. */
export type BroughtFile = { name: string; folder: string; size: number; media_type?: string; sha256: string; group: FileGroup };

const DOCUMENT = /\.(pdf|docx?|odt|rtf|txt|md|pptx?|key|odp|xlsx?|ods|numbers|pages|csv|html?)$/i;

/**
 * Where a file belongs, from the folder it was in, then its name, then its type. Only a starting point: people
 * can change it. The folder you chose is named first in the path, and its own name says nothing about one file.
 */
export function groupOf(name: string, folder: string): FileGroup {
  const words = `${folder.split("/").slice(1).join("/")}/`.toLowerCase();
  const own = name.toLowerCase();
  const SPEND = /invoice|billing|bills?\b|receipts?\b|spend|expense|statement/;
  // The folder a file sat in says the most about it, so it's asked first. "July invoice batch.xlsx" in an
  // inputs folder is something the pilot read, not something it spent.
  if (/prompt/.test(words)) return "prompt";
  if (SPEND.test(words)) return "spend";
  if (/(output|result|draft|deliverable|generated|export)/.test(words)) return "output";
  if (/(doc|source|reference|input|research|brief|policy|policies|guide)/.test(words)) return "document";
  // No folder to go by, so the file's own name is the only hint.
  if (/prompt/.test(own)) return "prompt";
  if (SPEND.test(own)) return "spend";
  if (DOCUMENT.test(own)) return "document";
  return "other";
}

// ---- The columns ----

export type LogField =
  | "date" | "title" | "summary" | "kind" | "tool" | "made_by" | "sources" | "sources_checked" | "checks"
  | "approved_by" | "cost" | "hours" | "tokens" | "outcome" | "next" | "next_owner" | "files" | "link";

/** What each column becomes, in words for the review. */
export const BECOMES: Record<LogField, string> = {
  date: "When it was done",
  title: "Work",
  summary: "What the work was, in more words",
  kind: "Kind, so policy can set the tier",
  tool: "Made with",
  made_by: "Made by, kept as words",
  sources: "Sources, unchecked",
  sources_checked: "What the log says about checking sources. Not a check.",
  checks: "Checks, quoted from the log",
  approved_by: "A note. Not a signature.",
  cost: "Cost, in dollars",
  hours: "Hours",
  tokens: "Tokens",
  outcome: "Outcome",
  next: "What happens next",
  next_owner: "Who owns what happens next, kept as words",
  files: "Files, matched by name to what you brought in",
  link: "A link to the work",
};

const SYNONYMS: Record<LogField, string[]> = {
  date: ["date", "when", "day", "date done", "done on", "made on", "created", "date made"],
  title: ["what was made", "work", "title", "output", "what", "deliverable", "item", "task", "piece of work", "name"],
  summary: ["summary", "description", "details", "notes", "about"],
  kind: ["kind of work", "kind", "type of work", "work type", "category", "type"],
  tool: ["tool", "tools", "made with", "model", "ai tool", "ai", "app"],
  made_by: ["made by", "who", "by", "author", "maker", "person", "done by"],
  sources: ["sources", "source", "inputs", "input", "references", "based on"],
  sources_checked: ["sources checked", "source checked", "checked sources", "verified sources"],
  checks: ["checks", "check", "tests", "test", "review", "qa", "tested", "quality check"],
  approved_by: ["approved by", "approver", "signed off by", "sign off", "signoff", "reviewed by"],
  cost: ["cost", "spend", "amount", "price", "usd", "cost usd", "cost in dollars", "dollars", "$"],
  hours: ["hours", "time spent", "hrs", "time"],
  tokens: ["tokens", "token count"],
  outcome: ["outcome", "result", "impact", "what it produced"],
  next: ["next step", "next", "what happens next", "follow up", "follow-up", "next action", "action"],
  next_owner: ["next owner", "owner", "owned by", "next step owner", "who owns it"],
  files: ["files", "file", "attachments", "attachment", "file name", "output file"],
  link: ["link", "url", "output link", "link to work"],
};

/** Columns that look like a verdict. An import never gets to set one. */
const VERDICTS: { words: string[]; claim: "tier" | "status" | "signed"; why: string }[] = [
  { words: ["risk", "risk tier", "tier", "risk level", "level", "risk rating"], claim: "tier", why: "Policy sets the tier, so Inkfast never reads one from an import. What the log said is shown on each receipt as the log's words." },
  { words: ["status", "state", "stage"], claim: "status", why: "Inkfast works out the status itself. What the log said is shown on each receipt as the log's words." },
  { words: ["approved", "approval", "signed", "signature", "stamp", "stamped", "signed off", "sign off status"], claim: "signed", why: "Only signing on this desk makes a signature. What the log said is shown on each receipt as the log's words." },
];

export const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();

const FIELD_OF = new Map<string, LogField>();
for (const [field, words] of Object.entries(SYNONYMS) as [LogField, string[]][]) for (const word of words) FIELD_OF.set(normalized(word), field);
const VERDICT_OF = new Map<string, (typeof VERDICTS)[number]>();
for (const verdict of VERDICTS) for (const word of verdict.words) VERDICT_OF.set(normalized(word), verdict);

export type Mapping = {
  fields: Partial<Record<LogField, number>>;
  claims: Partial<Record<"tier" | "status" | "signed", number>>;
  used: { column: string; becomes: string }[];
  unused: { column: string; why: string }[];
};

/** Matches the log's columns to fields by name. A column that matches nothing is listed, never dropped in silence. */
export function mapColumns(header: string[]): Mapping {
  const fields: Mapping["fields"] = {};
  const claims: Mapping["claims"] = {};
  const used: Mapping["used"] = [];
  const unused: Mapping["unused"] = [];
  const hasSummary = header.some((column) => FIELD_OF.get(normalized(column)) === "summary");
  header.forEach((column, index) => {
    const name = normalized(column);
    if (!name) {
      unused.push({ column: `Column ${index + 1}`, why: "It has no name, so Inkfast can't tell what it holds." });
      return;
    }
    const verdict = VERDICT_OF.get(name);
    if (verdict) {
      claims[verdict.claim] ??= index;
      unused.push({ column, why: verdict.why });
      return;
    }
    const field = FIELD_OF.get(name);
    if (!field) {
      unused.push({ column, why: hasSummary ? "Inkfast has no field for this." : "Inkfast has no field for this. To keep it, rename the column to Summary and bring the file back." });
      return;
    }
    if (fields[field] !== undefined) {
      unused.push({ column, why: `Already read from the ${header[fields[field]!]} column.` });
      return;
    }
    fields[field] = index;
    used.push({ column, becomes: BECOMES[field] });
  });
  return { fields, claims, used, unused };
}

const SPEND_DATE = ["date", "when", "day", "posted", "posting date", "transaction date", "billing date", "invoice date", "charged on", "period", "date charged"];
const SPEND_AMOUNT = ["amount", "cost", "total", "charge", "charges", "usd", "price", "spend", "debit", "value", "amount usd", "total usd", "$"];
const SPEND_WHAT = ["description", "item", "vendor", "merchant", "service", "product", "what", "memo", "details"];

const firstColumn = (header: string[], words: string[]) => {
  const wanted = new Set(words.map(normalized));
  const index = header.findIndex((column) => wanted.has(normalized(column)));
  return index === -1 ? undefined : index;
};

/** How a CSV looks: a pilot log has a column for what was made, a spend sheet has a date and an amount. */
export function classify(text: string): { as: "log" | "spend" | "file"; rows: number } {
  const table = readCsv(text);
  const rows = table.rows.filter((row) => !isEmptyRow(row.cells)).length;
  // A log is counted the way the review counts it, so the two steps never disagree: the template's example row
  // and empty rows aren't pieces of work.
  if (mapColumns(table.header).fields.title !== undefined) return { as: "log", rows: readPilot({ log: { name: "", text }, files: [], kinds: [] }).pieces.length };
  if (firstColumn(table.header, SPEND_DATE) !== undefined && firstColumn(table.header, SPEND_AMOUNT) !== undefined) return { as: "spend", rows };
  return { as: "file", rows };
}

// ---- The template ----

export const TEMPLATE_HEADER = ["Date", "What was made", "Summary", "Kind of work", "Tool", "Made by", "Sources", "Checks", "Approved by", "Cost", "Hours", "Outcome", "Next step", "Next owner", "Files"];
export const TEMPLATE_EXAMPLE = ["2026-08-18", "First 200 coded invoices", "The first batch of supplier invoices the assistant coded to accounts.", "Internal analysis", "ChatGPT", "Jordan Lee", "July invoice batch.xlsx", "Spot check of 40, 34 right", "Dana Okafor", "1250", "6", "", "", "", ""];

/** The pilot log template: headers and one example row, which is skipped if it's brought back unchanged. */
export const templateCsv = () => `${csvLine(TEMPLATE_HEADER)}\r\n${csvLine(TEMPLATE_EXAMPLE)}\r\n`;

/** A log to fill in, already holding a row for each output, its file named. For a pilot nobody kept a log for. */
export function logFromFiles(files: BroughtFile[]): string {
  const outputs = files.filter((file) => file.group === "output");
  const rows = outputs.map((file) => TEMPLATE_HEADER.map((column) => (column === "Files" ? file.name : "")));
  return [TEMPLATE_HEADER, ...rows].map(csvLine).join("\r\n") + "\r\n";
}

// ---- Kinds ----

export type KindChoice = { id: string; label: string };

const singular = (text: string) => normalized(text).split(" ").map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)).join(" ");

/** The kind a word names exactly, by its name or label, singular or plural. Nothing is matched for being close. */
export function kindByName(word: string, kinds: KindChoice[]): string | null {
  const said = singular(word);
  if (!said) return null;
  if (said === "not sure" || said === "not sure yet") return NOT_SURE;
  const found = kinds.find((kind) => singular(kind.id.replace(/_/g, " ")) === said || singular(kind.label) === said);
  return found ? found.id : null;
}

// ---- Reading the log and the spend sheet ----

export type Missing = "blank" | "no_column" | "no_log" | "unreadable";
export type Origin = "log" | "worked_out" | { missing: Missing };

/** Why something is missing, in a sentence for the receipt. */
export const MISSING_WORDS: Record<Missing, string> = {
  blank: "The pilot log left this blank.",
  no_column: "The pilot log has no column for this.",
  no_log: "No pilot log was brought in.",
  unreadable: "The pilot log has something here Inkfast couldn't read.",
};

export const gap = (missing: Missing, reason = MISSING_WORDS[missing]): Gap => ({ missing: true, reason });

/** One piece of work, rebuilt from one row. Not stored yet: the engine gives it an id and keeps it. */
export type Piece = {
  line: number;
  date: string | null;
  title: string;
  summary?: string;
  word?: string;
  kind: string;
  made_by?: string;
  tools: string[] | Missing;
  sources: { title: string; url?: string; file?: BroughtFile }[] | Missing;
  files: BroughtFile[];
  checks?: string;
  approved_by?: string;
  sources_checked?: string;
  cents?: number;
  hours?: number;
  tokens?: number;
  cost: "log" | Missing;
  outcome?: string;
  next?: string;
  next_owner?: string;
  link?: string;
  claims: { tier?: string; status?: string; signed?: string };
  origins: Record<string, Origin>;
  /** What the log said in a cell Inkfast couldn't read, so the receipt can quote it. */
  unread: { cost?: string; date?: string };
};

export type CellProblem = { file: string; line: number; text: string };

export type DateQuestion = { example: string; mdy: string; dmy: string };

export type SpendFacts = {
  name: string;
  cents: number;
  lines: number;
  first: string | null;
  last: string | null;
  date_column: string;
  amount_column: string;
  refunds: number;
};

export type Read = {
  log: null | { name: string; rows: number; mapping: Mapping; kinds: { word: string; rows: number; by_name: string | null; chosen: string }[] };
  spend: null | SpendFacts;
  pieces: Piece[];
  problems: CellProblem[];
  skipped: CellProblem[];
  date_question: DateQuestion | null;
  refused: string | null;
};

const MAX_ROWS = 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const spoken = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}, ${date.slice(0, 4)}`;

const splitList = (cell: string) => cell.split(/\s*(?:;|\n|\r|\|)\s*/).map((item) => item.trim()).filter(Boolean);
const isWeb = (text: string) => /^https?:\/\/\S+$/i.test(text);

/**
 * Reads what the pilot left behind. The same input always gives the same answer, so the review the person
 * checked is exactly what the server keeps. Answers the person gave on the review (which way dates run, what
 * each kind word means) go in; nothing else does.
 */
export function readPilot(input: {
  log?: { name: string; text: string };
  spend?: { name: string; text: string };
  files: BroughtFile[];
  kinds: KindChoice[];
  answers?: { date_order?: DateOrder; kinds?: Record<string, string> };
}): Read {
  const answers = input.answers ?? {};
  const problems: CellProblem[] = [];
  const skipped: CellProblem[] = [];
  const logTable = input.log ? readCsv(input.log.text) : null;
  const spendTable = input.spend ? readCsv(input.spend.text) : null;
  const mapping = logTable ? mapColumns(logTable.header) : null;
  const spendDate = spendTable ? firstColumn(spendTable.header, SPEND_DATE) : undefined;
  const spendAmount = spendTable ? firstColumn(spendTable.header, SPEND_AMOUNT) : undefined;

  const empty: Read = { log: null, spend: null, pieces: [], problems, skipped, date_question: null, refused: null };
  if (logTable && mapping && mapping.fields.title === undefined) return { ...empty, refused: `${input.log!.name} has no column for what was made, so it can't be read as the pilot log. Name a column "What was made", or read it as a file.` };
  if (spendTable && (spendDate === undefined || spendAmount === undefined)) return { ...empty, refused: `${input.spend!.name} needs a date column and an amount column to be read as spend.` };
  const logRows = logTable ? logTable.rows.filter((row) => !isEmptyRow(row.cells)) : [];
  // An empty row in the middle of the log is said out loud. Empty rows after the last piece are just the end of the sheet.
  if (logTable && logRows.length) {
    const lastLine = logRows[logRows.length - 1].line;
    for (const row of logTable.rows) if (isEmptyRow(row.cells) && row.line < lastLine) skipped.push({ file: input.log!.name, line: row.line, text: "It's blank, so it isn't one of the rows read." });
    for (const line of logTable.ragged) problems.push({ file: input.log!.name, line, text: "Its cells don't line up with the columns, so check this row in your spreadsheet. Cells past the last column aren't read." });
  }
  if (logRows.length > MAX_ROWS) return { ...empty, refused: `That pilot log has more than ${MAX_ROWS.toLocaleString("en-US")} rows. Split it, or bring in the first ${MAX_ROWS.toLocaleString("en-US")}.` };

  // Which way number dates run: one question for both files, asked only when nothing settles it.
  const dateCells = [
    ...(logTable && mapping?.fields.date !== undefined ? logRows.map((row) => row.cells[mapping.fields.date!]) : []),
    ...(spendTable && spendDate !== undefined ? spendTable.rows.map((row) => row.cells[spendDate]) : []),
  ];
  const finding = dateOrderOf(dateCells);
  const order: DateOrder = answers.date_order ?? finding.order;
  let date_question: DateQuestion | null = null;
  if (finding.ambiguous) {
    const mdy = readDate(finding.example, "mdy");
    const dmy = readDate(finding.example, "dmy");
    if (mdy.ok && dmy.ok) date_question = { example: finding.example, mdy: spoken(mdy.date), dmy: spoken(dmy.date) };
  }

  // ---- The log, row by row ----
  const pieces: Piece[] = [];
  const byName = new Map<string, BroughtFile[]>();
  for (const file of input.files) byName.set(file.name.toLowerCase(), [...(byName.get(file.name.toLowerCase()) ?? []), file]);
  const wordCounts = new Map<string, number>();
  if (logTable && mapping) {
    const name = input.log!.name;
    const { fields, claims } = mapping;
    const exampleRow = TEMPLATE_HEADER.map((column) => normalized(column));
    for (const row of logRows) {
      const cell = (field: LogField) => (fields[field] === undefined ? undefined : unguard(row.cells[fields[field]!]));
      const origins: Record<string, Origin> = {};
      const unread: Piece["unread"] = {};
      const said = (field: LogField, key: string = field) => {
        const value = cell(field);
        if (value === undefined) origins[key] = { missing: "no_column" };
        else if (value === "") origins[key] = { missing: "blank" };
        else origins[key] = "log";
        return value || undefined;
      };
      // The template's own example, brought back as it was, isn't the pilot's work. A column the log doesn't have
      // can't disagree, so a log saved from an older template, or with a column removed, is still recognized.
      const asTemplate = TEMPLATE_HEADER.every((column, i) => {
        const index = logTable.header.findIndex((h) => normalized(h) === exampleRow[i]);
        return index === -1 ? column !== "What was made" : row.cells[index] === TEMPLATE_EXAMPLE[i];
      });
      if (asTemplate) {
        skipped.push({ file: name, line: row.line, text: "It's the template's example row, unchanged." });
        continue;
      }

      const rawTitle = said("title");
      const title = rawTitle ? rawTitle.slice(0, 120) : `Untitled work, row ${row.line}`;
      if (rawTitle && rawTitle.length > 120) problems.push({ file: name, line: row.line, text: "What was made is longer than one line, so it was cut to 120 characters. The whole of it is kept in the summary." });

      let date: string | null = null;
      const rawDate = said("date");
      if (rawDate) {
        const read = readDate(rawDate, order);
        if (read.ok) date = read.date;
        else {
          origins.date = { missing: "unreadable" };
          unread.date = rawDate;
          problems.push({ file: name, line: row.line, text: `The date says "${rawDate}", which isn't a date Inkfast can read, so it stays blank.` });
        }
      }

      const word = said("kind");
      if (word) wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);

      const rawTools = said("tool", "made_with");
      const tools: Piece["tools"] = rawTools ? splitList(rawTools.replace(/,/g, ";")) : (origins.made_with as { missing: Missing }).missing;

      const rawSources = said("sources");
      let sources: Piece["sources"] = rawSources === undefined ? (origins.sources as { missing: Missing }).missing : [];
      if (rawSources) {
        sources = splitList(rawSources).map((item) => {
          const matches = byName.get(item.toLowerCase());
          if (matches?.length === 1) return { title: item, file: matches[0] };
          if (isWeb(item)) return { title: item, url: item };
          return { title: item };
        });
      }

      const files: BroughtFile[] = [];
      const rawFiles = said("files");
      if (rawFiles) {
        for (const item of splitList(rawFiles)) {
          const matches = byName.get(item.toLowerCase()) ?? [];
          if (matches.length === 1) files.push(matches[0]);
          else if (matches.length > 1) problems.push({ file: name, line: row.line, text: `The file "${item}" matches ${matches.length} files with that name in different folders, so it isn't tied to this work.` });
          else problems.push({ file: name, line: row.line, text: `The file "${item}" isn't among the files you brought in.` });
        }
      }

      const delimiter = logTable.delimiter;
      let cents: number | undefined;
      const rawCost = said("cost");
      if (rawCost) {
        const read = readDollars(rawCost, delimiter);
        if (read.ok && read.cents >= 0) cents = read.cents;
        else {
          origins.cost = { missing: "unreadable" };
          unread.cost = rawCost;
          const why = read.ok ? "is below zero" : read.reason === "not_dollars" ? "isn't in dollars" : "isn't a number";
          problems.push({ file: name, line: row.line, text: `The cost says "${rawCost}", which ${why}, so the cost stays blank.` });
        }
      }
      const rawHours = said("hours");
      const hours = rawHours ? readNumber(rawHours) ?? undefined : undefined;
      if (rawHours && hours === undefined) {
        origins.hours = { missing: "unreadable" };
        problems.push({ file: name, line: row.line, text: `The hours say "${rawHours}", which isn't a number, so they stay blank.` });
      }
      const rawTokens = said("tokens");
      const tokens = rawTokens ? readNumber(rawTokens) ?? undefined : undefined;
      if (rawTokens && (tokens === undefined || !Number.isInteger(tokens))) {
        origins.tokens = { missing: "unreadable" };
        problems.push({ file: name, line: row.line, text: `The tokens say "${rawTokens}", which isn't a whole number, so they stay blank.` });
      }
      const known = cents !== undefined || hours !== undefined || (tokens !== undefined && Number.isInteger(tokens));
      const costOrigin = origins.cost;
      const cost: Piece["cost"] = known ? "log" : typeof costOrigin === "object" ? costOrigin.missing : "blank";

      const rawLink = said("link");
      if (rawLink && !isWeb(rawLink)) problems.push({ file: name, line: row.line, text: `The link says "${rawLink}", which isn't a web address, so it isn't used.` });

      const claim = (key: "tier" | "status" | "signed") => (claims[key] === undefined ? undefined : row.cells[claims[key]!] || undefined);
      pieces.push({
        line: row.line,
        date,
        title,
        summary: said("summary") ?? (rawTitle && rawTitle.length > 120 ? rawTitle : undefined),
        word,
        kind: NOT_SURE,
        made_by: said("made_by"),
        tools,
        sources,
        files,
        checks: said("checks"),
        approved_by: said("approved_by"),
        sources_checked: said("sources_checked"),
        cents,
        hours,
        tokens: tokens !== undefined && Number.isInteger(tokens) ? tokens : undefined,
        cost,
        outcome: said("outcome"),
        next: said("next"),
        next_owner: said("next_owner"),
        link: rawLink && isWeb(rawLink) ? rawLink : undefined,
        claims: { tier: claim("tier"), status: claim("status"), signed: claim("signed") },
        origins,
        unread,
      });
    }
  }

  // Each word the log uses for a kind of work, with what it counts as: the person's choice, an exact name match, or Not sure yet.
  const kindRows = [...wordCounts.entries()].map(([word, rows]) => {
    const exact = kindByName(word, input.kinds);
    const picked = answers.kinds?.[word];
    const valid = picked === NOT_SURE || input.kinds.some((kind) => kind.id === picked);
    return { word, rows, by_name: exact, chosen: valid ? picked! : exact ?? NOT_SURE };
  });
  const chosen = new Map(kindRows.map((row) => [row.word, row.chosen]));
  for (const piece of pieces) {
    if (piece.word) {
      piece.kind = chosen.get(piece.word) ?? NOT_SURE;
      piece.origins.kind = "worked_out";
    } else piece.origins.kind = piece.origins.kind ?? { missing: "blank" };
  }

  // ---- The spend sheet ----
  let spend: SpendFacts | null = null;
  if (spendTable && spendDate !== undefined && spendAmount !== undefined) {
    const name = input.spend!.name;
    let cents = 0;
    let lines = 0;
    let refunds = 0;
    let first: string | null = null;
    let last: string | null = null;
    for (const row of spendTable.rows) {
      if (isEmptyRow(row.cells)) continue;
      const amountText = row.cells[spendAmount];
      const dateText = row.cells[spendDate];
      const amount = readDollars(amountText, spendTable.delimiter);
      const when = readDate(dateText, order);
      if (!amount.ok) {
        if (amount.reason === "blank") skipped.push({ file: name, line: row.line, text: "It has no amount." });
        else if (amount.reason === "not_dollars") skipped.push({ file: name, line: row.line, text: `It's in another currency ("${amountText}"). Inkfast only adds up dollars.` });
        else problems.push({ file: name, line: row.line, text: `The amount says "${amountText}", which isn't a number, so the line isn't counted.` });
        continue;
      }
      if (!when.ok) {
        problems.push({ file: name, line: row.line, text: dateText ? `The date says "${dateText}", which isn't a date Inkfast can read. The amount still counts.` : "It has no date. The amount still counts." });
      } else {
        if (!first || when.date < first) first = when.date;
        if (!last || when.date > last) last = when.date;
      }
      if (amount.cents < 0) refunds += 1;
      cents += amount.cents;
      lines += 1;
    }
    spend = { name, cents, lines, first, last, date_column: spendTable.header[spendDate], amount_column: spendTable.header[spendAmount], refunds };
  }

  return {
    log: logTable && mapping ? { name: input.log!.name, rows: pieces.length, mapping, kinds: kindRows } : null,
    spend,
    pieces,
    problems,
    skipped,
    date_question,
    refused: null,
  };
}

/** Totals in whole cents, and how many pieces they come from, so a total never pretends to be complete. */
export function logTotal(pieces: Piece[]) {
  const costed = pieces.filter((piece) => piece.cents !== undefined);
  return { cents: costed.reduce((sum, piece) => sum + piece.cents!, 0), from: costed.length, of: pieces.length };
}


/** For tests and the review: the table a Read was made from. */
export type { Table };
