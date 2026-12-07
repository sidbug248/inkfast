import { expect, test } from "@playwright/test";
import { csvLine, dateOrderOf, looksLikeFormula, readCsv, readDate, readDollars, readNumber, unguard } from "../../src/lib/csv";

// The reader every rescue import goes through. It never guesses: what it can't read says why and stays blank.

test.describe("reading CSV", () => {
  test("a plain file, with its header and the line each row started on", () => {
    const table = readCsv("Date,What was made,Cost\n2026-08-18,First batch,1250\n2026-09-02,Second batch,1900\n");
    expect(table.delimiter).toBe(",");
    expect(table.header).toEqual(["Date", "What was made", "Cost"]);
    expect(table.rows).toEqual([
      { line: 2, cells: ["2026-08-18", "First batch", "1250"] },
      { line: 3, cells: ["2026-09-02", "Second batch", "1900"] },
    ]);
    expect(table.ragged).toEqual([]);
  });

  test("quoted cells keep their commas, quotes and line breaks", () => {
    const table = readCsv('Title,Checks\r\n"Coding, batch 2","Spot check of 40, ""34 right""\r\nsecond line"\r\nNext,x\r\n');
    expect(table.rows[0].cells).toEqual(["Coding, batch 2", 'Spot check of 40, "34 right"\r\nsecond line'.replace("\r\n", "\r\n")]);
    expect(table.rows[0].line).toBe(2);
    // The row after a cell with a line break starts on the right line.
    expect(table.rows[1]).toEqual({ line: 4, cells: ["Next", "x"] });
  });

  test("a byte-order mark from Excel's CSV UTF-8 is not part of the first column's name", () => {
    expect(readCsv("﻿Date,Cost\n2026-08-01,5\n").header).toEqual(["Date", "Cost"]);
  });

  test("semicolons from European Excel, and tabs, are recognized from the header line", () => {
    const semi = readCsv("Datum;Betrag;Note\n01.08.2026;1.250,50;\"a; b\"\n");
    expect(semi.delimiter).toBe(";");
    expect(semi.rows[0].cells).toEqual(["01.08.2026", "1.250,50", "a; b"]);
    const tabs = readCsv("Date\tAmount\n2026-08-01\t40\n");
    expect(tabs.delimiter).toBe("\t");
    expect(tabs.rows[0].cells).toEqual(["2026-08-01", "40"]);
  });

  test("a comma inside quotes on the header line doesn't fool the delimiter", () => {
    expect(readCsv('"Cost, in dollars";Date;Who\n5;2026-08-01;Jo\n').delimiter).toBe(";");
  });

  test("short and long rows are padded or trimmed to the header, and named", () => {
    const table = readCsv("A,B,C\n1,2\n1,2,3,4\n1,2,3,\n,,\n");
    expect(table.rows.map((r) => r.cells)).toEqual([["1", "2", ""], ["1", "2", "3"], ["1", "2", "3"], ["", "", ""]]);
    // A trailing empty cell isn't ragged, and neither is an empty row.
    expect(table.ragged).toEqual([2, 3]);
  });

  test("blank lines before the header are skipped, and cells are trimmed", () => {
    const table = readCsv("\n\n  Date , Cost \n 2026-08-01 , 5 \n");
    expect(table.header).toEqual(["Date", "Cost"]);
    expect(table.rows[0]).toEqual({ line: 4, cells: ["2026-08-01", "5"] });
  });

  test("an empty file is an empty table, not an error", () => {
    expect(readCsv("")).toEqual({ delimiter: ",", header: [], rows: [], ragged: [] });
    expect(readCsv("﻿\r\n\r\n").header).toEqual([]);
  });

  test("an unclosed quote keeps everything after it in one cell instead of inventing rows", () => {
    const table = readCsv('A,B\n1,"never closed\n2,3\n');
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0].cells[1]).toBe("never closed\n2,3\n".trim());
  });
});

test.describe("reading dollars", () => {
  const cents = (text: string, delimiter?: "," | ";" | "\t") => readDollars(text, delimiter);

  test("the ways people write dollars all read, in whole cents", () => {
    expect(cents("1250")).toEqual({ ok: true, cents: 125000 });
    expect(cents("$1,250.00")).toEqual({ ok: true, cents: 125000 });
    expect(cents(" 1,250.5 ")).toEqual({ ok: true, cents: 125050 });
    expect(cents("USD 12.5")).toEqual({ ok: true, cents: 1250 });
    expect(cents("US$ 7")).toEqual({ ok: true, cents: 700 });
    expect(cents(".99")).toEqual({ ok: true, cents: 99 });
    expect(cents("0")).toEqual({ ok: true, cents: 0 });
    expect(cents("0.125")).toEqual({ ok: true, cents: 13 });
  });

  test("refunds read as negative", () => {
    expect(cents("(40.00)")).toEqual({ ok: true, cents: -4000 });
    expect(cents("-40")).toEqual({ ok: true, cents: -4000 });
    expect(cents("-$40")).toEqual({ ok: true, cents: -4000 });
    expect(cents("$-40")).toEqual({ ok: true, cents: -4000 });
  });

  test("European Excel's numbers read in a semicolon file", () => {
    expect(cents("1.250,50", ";")).toEqual({ ok: true, cents: 125050 });
    expect(cents("12,5", ";")).toEqual({ ok: true, cents: 1250 });
    expect(cents("1250", ";")).toEqual({ ok: true, cents: 125000 });
  });

  test("other money is refused, never converted", () => {
    for (const text of ["€40", "40 EUR", "£12.00", "GBP 3", "¥500", "CAD 40"]) expect(cents(text), text).toEqual({ ok: false, reason: "not_dollars" });
  });

  test("a blank stays blank and words stay unread. Neither becomes zero", () => {
    expect(cents("")).toEqual({ ok: false, reason: "blank" });
    expect(cents("   ")).toEqual({ ok: false, reason: "blank" });
    for (const text of ["TBD", "n/a", "about 300", "$", "1,25,0", "12.34.56", "1e5", "=SUM(A1:A3)"]) {
      expect(cents(text), text).toEqual({ ok: false, reason: "not_a_number" });
    }
  });

  test("hours and tokens are plain numbers, never money", () => {
    expect(readNumber("6")).toBe(6);
    expect(readNumber("1,200")).toBe(1200);
    expect(readNumber("2.5")).toBe(2.5);
    expect(readNumber("")).toBeNull();
    expect(readNumber("TBD")).toBeNull();
    expect(readNumber("-3")).toBeNull();
  });
});

test.describe("reading dates", () => {
  test("ISO dates, with or without a time", () => {
    expect(readDate("2026-08-18")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("2026-8-4")).toEqual({ ok: true, date: "2026-08-04" });
    expect(readDate("2026-08-18T14:30:00Z")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("2026-08-18 14:30")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("2026/08/18")).toEqual({ ok: true, date: "2026-08-18" });
  });

  test("written months", () => {
    expect(readDate("Aug 18, 2026")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("August 18 2026")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("Sept. 2, 2026")).toEqual({ ok: true, date: "2026-09-02" });
    expect(readDate("18 Aug 2026")).toEqual({ ok: true, date: "2026-08-18" });
    expect(readDate("2nd September 2026")).toEqual({ ok: true, date: "2026-09-02" });
    expect(readDate("18-Aug-2026")).toEqual({ ok: true, date: "2026-08-18" });
  });

  test("number dates follow the order they're given", () => {
    expect(readDate("08/04/2026", "mdy")).toEqual({ ok: true, date: "2026-08-04" });
    expect(readDate("08/04/2026", "dmy")).toEqual({ ok: true, date: "2026-04-08" });
    expect(readDate("8/4/26", "mdy")).toEqual({ ok: true, date: "2026-08-04" });
    expect(readDate("04.08.2026", "dmy")).toEqual({ ok: true, date: "2026-08-04" });
  });

  test("a date that can't be real isn't one", () => {
    for (const text of ["2026-02-30", "13/13/2026", "2026-13-01", "Smarch 3, 2026", "soon", "Q3", "1/2", "2026"]) {
      expect(readDate(text), text).toEqual({ ok: false, reason: "not_a_date" });
    }
    expect(readDate("02/29/2028")).toEqual({ ok: true, date: "2028-02-29" });
    expect(readDate("")).toEqual({ ok: false, reason: "blank" });
  });

  test("a column's order is settled by a day over 12, and asked about only when nothing settles it", () => {
    expect(dateOrderOf(["08/04/2026", "08/25/2026"])).toEqual({ order: "mdy", ambiguous: false });
    expect(dateOrderOf(["04/08/2026", "25/08/2026"])).toEqual({ order: "dmy", ambiguous: false });
    expect(dateOrderOf(["08/04/2026", "09/02/2026"])).toEqual({ order: "mdy", ambiguous: true, example: "08/04/2026" });
    // The same number both ways reads the same, so there's nothing to ask.
    expect(dateOrderOf(["08/08/2026", "2026-09-02", "Aug 4, 2026"])).toEqual({ order: "mdy", ambiguous: false });
    expect(dateOrderOf([])).toEqual({ order: "mdy", ambiguous: false });
  });
});

test.describe("writing CSV", () => {
  test("only what needs quotes gets them", () => {
    expect(csvLine(["Date", "What was made", "Spot check of 40, 34 right", 'He said "fine"', "two\nlines"])).toBe(
      'Date,What was made,"Spot check of 40, 34 right","He said ""fine""","two\nlines"',
    );
  });

  test("a cell a spreadsheet would run as a formula is written as text, and comes back as it was", () => {
    expect(looksLikeFormula("=HYPERLINK(\"x\")")).toBe(true);
    expect(looksLikeFormula("+1")).toBe(true);
    expect(looksLikeFormula("@SUM")).toBe(true);
    expect(looksLikeFormula("-cmd")).toBe(true);
    expect(looksLikeFormula("-40")).toBe(false);
    expect(looksLikeFormula("notes.docx")).toBe(false);
    const line = csvLine(["=evil.xlsx", "ok.pdf"]);
    expect(line).toBe("'=evil.xlsx,ok.pdf");
    const back = readCsv(`Files,Other\n${line}\n`).rows[0].cells.map(unguard);
    expect(back).toEqual(["=evil.xlsx", "ok.pdf"]);
    expect(unguard("'plain")).toBe("'plain");
  });
});
