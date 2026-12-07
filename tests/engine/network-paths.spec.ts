import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { createReceipt, Refused, stampReceipt } from "../../src/engine/desk";
import { savePerson } from "../../src/engine/records";
import { fingerprintSources } from "../../src/engine/sources";
import { readAgentAddition, readAgentDraft } from "../../src/lib/agent-draft";
import { isNetworkPath, looksLikePath } from "../../src/lib/local-path";
import type { LocalFile, Source } from "../../src/lib/types";

// A source can name a file on another computer. Opening one makes Windows contact that computer and send it this
// computer's sign-in, so an agent can never name one, and a person is asked before Inkfast opens it. These tests
// never open a network path for real: a stand-in reader records every path it's asked to read.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `network-paths-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("a network share or a file address with a host is a network path; this computer's own files aren't", () => {
  for (const path of ["\\\\files\\share\\q3.xlsx", "\\\\?\\UNC\\files\\share\\q3.xlsx", "//files/share/q3.xlsx", "file://files/share/q3.xlsx", "FILE://10.0.0.5/c$/q3.xlsx", " \\\\files\\share\\a.xlsx "]) {
    expect(isNetworkPath(path), path).toBe(true);
  }
  for (const path of ["C:\\Finance\\q3.xlsx", "c:/Finance/q3.xlsx", "\\\\?\\C:\\Finance\\q3.xlsx", "\\\\.\\D:\\q3.xlsx", "file:///C:/Finance/q3.xlsx", "file://localhost/C:/Finance/q3.xlsx", "/Users/sam/q3.xlsx", "q3.xlsx", "https://files.example/q3.xlsx"]) {
    expect(isNetworkPath(path), path).toBe(false);
  }
  // Both kinds are still paths, so a person can name one and is asked about it at signing.
  expect(looksLikePath("\\\\files\\share\\q3.xlsx")).toBe(true);
  expect(looksLikePath("file://files/share/q3.xlsx")).toBe(true);
});

test("an agent can't name a file on another computer, in a draft or an addition, from MCP or the drop folder", () => {
  const why = "is a file on another computer, a network share. An agent can't name one, because opening it would send this computer's sign-in to that computer. Copy the file to this computer and name that path, or leave the path out.";
  for (const path of ["\\\\files\\share\\a.xlsx", "file://files/share/a.xlsx"]) {
    for (const fromFile of [false, true]) {
      const read = readAgentDraft({ ...(fromFile ? { agent: "Local Qwen" } : {}), title: "Summary", asked: "Summarize it.", sources: [{ title: "Q3", path }] }, fromFile);
      expect(read.ok).toBe(false);
      expect(read.ok ? [] : read.problems).toContain(`sources[0].path ${why}`);
    }
    const added = readAgentAddition({ sources: [{ title: "Q3", path }] });
    expect(added.ok ? [] : added.problems).toContain(`sources[0].path ${why}`);
  }
  // A file on this computer is still fine.
  expect(readAgentDraft({ title: "Summary", asked: "Summarize it.", sources: [{ title: "Q3", path: "C:\\Finance\\q3.xlsx" }] }).ok).toBe(true);
});

test("fingerprinting never reads a network file without a yes, and reads it with one", () => {
  const asked: string[] = [];
  const reader = (path: string, at: string): LocalFile => {
    asked.push(path);
    return { path, sha256: "a".repeat(64), size: 1, at };
  };
  const sources: Source[] = [
    { title: "Here", local: { path: "C:\\Finance\\q3.xlsx" }, checked: true, private: false },
    { title: "There", local: { path: "\\\\files\\share\\q3.xlsx" }, checked: true, private: false },
  ];
  const at = "2026-11-29T12:00:00.000Z";
  const without = fingerprintSources(sources, at, false, reader) as Source[];
  expect(asked).toEqual(["C:\\Finance\\q3.xlsx"]);
  expect(without[1].local).toEqual({ path: "\\\\files\\share\\q3.xlsx", at, not_read: true });
  asked.length = 0;
  const withYes = fingerprintSources(sources, at, true, reader) as Source[];
  expect(asked).toEqual(["C:\\Finance\\q3.xlsx", "\\\\files\\share\\q3.xlsx"]);
  expect(withYes[1].local?.sha256).toBe("a".repeat(64));
});

test("signing work with a network file waits for a yes or a no, and a no signs it unread", () => {
  const db = deskDb();
  savePerson(db, { name: "Sam Cole", role: "Finance Director", can_sign: true });
  const receipt = createReceipt(db, {
    title: "Q4 forecast",
    kind: "internal_briefing",
    made_by: { name: "Sam Cole" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Q3 actuals", local: { path: "\\\\files.invalid\\finance\\q3.xlsx" }, checked: true, checked_by: "Sam Cole" }],
    checks: [],
    cost: { total_usd: 2, private: false },
  });
  let refused: Refused | null = null;
  try {
    stampReceipt(db, receipt.id, { approver: "Sam Cole", next: { finished: true } });
  } catch (error) {
    refused = error as Refused;
  }
  expect(refused).toBeInstanceOf(Refused);
  expect(refused!.fields?.network_files).toBe("“Q3 actuals” is a file on another computer. Say whether Inkfast may open it over the network to fingerprint it. Nothing was signed.");
  expect(() => stampReceipt(db, receipt.id, { approver: "Sam Cole", next: { finished: true }, network_files: "yes" })).toThrow(Refused);
  // No: signed, and the file is never opened. Had it been opened, a made-up host would read as missing.
  const signed = stampReceipt(db, receipt.id, { approver: "Sam Cole", next: { finished: true }, network_files: false });
  const sources = signed.sources as Source[];
  expect(signed.status).toBe("stamped");
  expect(sources[0].local).toEqual({ path: "\\\\files.invalid\\finance\\q3.xlsx", at: (signed.approved_by as { at: string }).at, not_read: true });
});
