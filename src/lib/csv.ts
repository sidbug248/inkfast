// Reads the spreadsheets a stalled pilot left behind: CSV text, dates and dollars. Written here with no
// dependency, and it only ever reads. It never guesses: a cell it can't read says why, and stays blank.

export type Delimiter = "," | ";" | "\t";
export type Table = { delimiter: Delimiter; header: string[]; rows: { line: number; cells: string[] }[]; ragged: number[] };

const DELIMITERS: Delimiter[] = [",", ";", "\t"];

/** How often each delimiter appears on the first line, outside quotes. The most common one wins, comma on a tie. */
function delimiterOf(text: string): Delimiter {
  const counts = new Map<Delimiter, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && counts.has(char as Delimiter)) counts.set(char as Delimiter, counts.get(char as Delimiter)! + 1);
  }
  return DELIMITERS.reduce((best, d) => (counts.get(d)! > counts.get(best)! ? d : best), ",");
}

/**
 * Splits CSV text into rows of cells. Handles quoted cells with commas, quotes ("") and line breaks inside,
 * a byte-order mark, CRLF or LF, and the semicolons and tabs other spreadsheet programs save with.
 * Each row keeps the line it started on, so the review can name it.
 */
export function readCsv(input: string): Table {
  const text = input.replace(/^﻿/, "");
  const delimiter = delimiterOf(text);
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let touched = false;
  const endCell = () => {
    cells.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    records.push({ line: startLine, cells });
    cells = [];
    touched = false;
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (!touched) {
      startLine = line;
      touched = true;
    }
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else {
        if (char === "\n") line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === delimiter) endCell();
    else if (char === "\r") {
      if (text[i + 1] === "\n") i += 1;
      line += 1;
      endRow();
    } else if (char === "\n") {
      line += 1;
      endRow();
    } else cell += char;
  }
  if (touched) endRow();

  const clean = records.map((record) => ({ line: record.line, cells: record.cells.map((c) => c.trim()) }));
  const headerAt = clean.findIndex((record) => record.cells.some((c) => c !== ""));
  if (headerAt === -1) return { delimiter, header: [], rows: [], ragged: [] };
  const header = clean[headerAt].cells;
  while (header.length && header[header.length - 1] === "") header.pop();
  const ragged: number[] = [];
  const rows = clean.slice(headerAt + 1).map((record) => {
    const extra = record.cells.slice(header.length);
    if (record.cells.length < header.length || extra.some((c) => c !== "")) {
      if (record.cells.some((c) => c !== "")) ragged.push(record.line);
    }
    const cells = record.cells.slice(0, header.length);
    while (cells.length < header.length) cells.push("");
    return { line: record.line, cells };
  });
  return { delimiter, header, rows, ragged };
}

export const isEmptyRow = (cells: string[]) => cells.every((c) => c === "");

/** Spreadsheet formulas start with these. A cell is never evaluated, and one that looks like a formula is read as words. */
export const looksLikeFormula = (cell: string) => /^[=+@]/.test(cell) || /^-[^\d.,(]/.test(cell);

export type Money = { ok: true; cents: number } | { ok: false; reason: "blank" | "not_dollars" | "not_a_number" };

const OTHER_CURRENCY = /[€£¥₹₩₽]|\b(EUR|GBP|JPY|CAD|AUD|CHF|INR|CNY|MXN)\b/i;

/**
 * Dollars, in whole cents. "$1,250.00", "1250", "USD 12.5", "(40.00)" and "-40" all read. Euros, pounds and
 * other money are refused rather than converted, and "TBD" stays blank instead of becoming zero.
 * With a semicolon file, "1.250,50" reads as European Excel writes it.
 */
export function readDollars(input: string, delimiter: Delimiter = ","): Money {
  const raw = input.trim();
  if (!raw) return { ok: false, reason: "blank" };
  if (OTHER_CURRENCY.test(raw)) return { ok: false, reason: "not_dollars" };
  let text = raw.replace(/\bUSD\b|US\$|\$/gi, "").replace(/\s/g, "");
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith("-")) {
    negative = !negative;
    text = text.slice(1);
  }
  if (text.endsWith("-")) {
    negative = !negative;
    text = text.slice(0, -1);
  }
  text = text.replace(/^\$/, "");
  let whole: string;
  let fraction = "";
  const european = delimiter === ";" && /^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+,\d{1,2}$/.test(text);
  if (european) {
    const [w, f = ""] = text.split(",");
    whole = w.replace(/\./g, "");
    fraction = f;
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$|^\d+(\.\d+)?$|^\.\d+$/.test(text)) {
    const [w, f = ""] = text.replace(/,/g, "").split(".");
    whole = w || "0";
    fraction = f;
  } else return { ok: false, reason: "not_a_number" };
  if (fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) {
    // Fractions of a cent round to the nearest cent, half away from zero.
    const value = Math.round(Number(`${whole}.${fraction}`) * 100);
    return { ok: true, cents: negative ? -value : value };
  }
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents)) return { ok: false, reason: "not_a_number" };
  return { ok: true, cents: negative && cents !== 0 ? -cents : cents };
}

/** A plain number of something, like hours or tokens. Never money. */
export function readNumber(input: string): number | null {
  const text = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export type DateOrder = "mdy" | "dmy";
export type ReadDate = { ok: true; date: string } | { ok: false; reason: "blank" | "not_a_date" };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

function calendar(year: number, month: number, day: number): ReadDate {
  if (year < 100) year += 2000;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return { ok: false, reason: "not_a_date" };
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > days) return { ok: false, reason: "not_a_date" };
  return { ok: true, date: `${year}-${pad(month)}-${pad(day)}` };
}

const monthOf = (word: string) => {
  const index = MONTHS.indexOf(word.slice(0, 3).toLowerCase());
  return index === -1 ? 0 : index + 1;
};

/**
 * A calendar date, as YYYY-MM-DD. ISO dates, "Aug 18, 2026", "18 Aug 2026", and numbers with slashes, dots or
 * dashes, read in the given order. A time after the date is ignored, since a log's times have no zone.
 */
export function readDate(input: string, order: DateOrder = "mdy"): ReadDate {
  const text = input.trim();
  if (!text) return { ok: false, reason: "blank" };
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  if (match) return calendar(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s.*)?$/.exec(text);
  if (match) return calendar(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(text);
  if (match) {
    const [a, b, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return order === "mdy" ? calendar(year, a, b) : calendar(year, b, a);
  }
  match = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(text);
  if (match && monthOf(match[1])) return calendar(Number(match[3]), monthOf(match[1]), Number(match[2]));
  match = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4})$/.exec(text);
  if (match && monthOf(match[2])) return calendar(Number(match[3]), monthOf(match[2]), Number(match[1]));
  return { ok: false, reason: "not_a_date" };
}

export type OrderFinding = { order: DateOrder; ambiguous: false } | { order: DateOrder; ambiguous: true; example: string };

/**
 * Which way a column's number dates run. A day over 12 settles it. If nothing settles it and some date
 * would read differently the other way, the review asks once, using that date as the example.
 */
export function dateOrderOf(values: string[]): OrderFinding {
  let mdy = false;
  let dmy = false;
  let example: string | undefined;
  for (const value of values) {
    const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})/.exec(value.trim());
    if (!match) continue;
    const [a, b] = [Number(match[1]), Number(match[2])];
    if (a > 12 && b <= 12) dmy = true;
    else if (b > 12 && a <= 12) mdy = true;
    else if (a !== b && a <= 12 && b <= 12) example ??= value.trim();
  }
  if (dmy && !mdy) return { order: "dmy", ambiguous: false };
  if (mdy || !example) return { order: "mdy", ambiguous: false };
  return { order: "mdy", ambiguous: true, example };
}

/**
 * Writes one CSV line, quoting only what needs it. For the template and "start a log from these files".
 * A cell a spreadsheet would run as a formula gets an apostrophe in front, which spreadsheets show as text.
 */
export function csvLine(cells: string[]): string {
  return cells
    .map((value) => (looksLikeFormula(value) ? `'${value}` : value))
    .map((cell) => (/[",\r\n]/.test(cell) || /^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
    .join(",");
}

/** Undoes csvLine's apostrophe, so a file name written out and brought back still matches. */
export const unguard = (cell: string) => (/^'[=+@-]/.test(cell) ? cell.slice(1) : cell);
