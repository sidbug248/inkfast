import { expect, test } from "@playwright/test";
import { GROUPS, groupOf, historyCsv, markRepeats, sentenceFor, type LoggedEvent, type Names } from "../../src/lib/history";

// Every kind of event the desk records gets one plain sentence, with no blanks, no private values and no em dashes.

const names: Names = {
  receipts: new Map([
    ["r-1", { title: "Holiday demand forecast", rebuilt: false }],
    ["rb-1", { title: "Invoice batch", rebuilt: true }],
  ]),
  rescues: new Map([["p-1", "Invoice Coding Assistant"]]),
};

let seq = 0;
const event = (type: string, detail: unknown = null, receipt_id: string | null = "r-1", actor: string | null = "Tomás Herrera"): LoggedEvent => ({ seq: ++seq, at: "2026-11-12T21:12:00Z", receipt_id, actor, type, detail });

const EVERY: LoggedEvent[] = [
  event("made"),
  event("made", { replaces: "r-0" }),
  event("made", null, "rb-1"),
  event("edited"),
  event("kind_changed", { from: "internal_briefing", to: "financial_forecast", from_level: "low", to_level: "high" }),
  event("name_fixed", { from: "Tomas Herera", to: "Tomás Herrera" }),
  event("stamped", null, "r-1", "Grace Lindqvist"),
  event("withdrawn", { reason: "Wrong quarter" }),
  event("withdrawn_after_signing", { reason: "The totals were off." }),
  event("added_after_signing", { field: "outcome" }),
  event("added_after_signing", { field: "cost" }),
  event("added_after_signing", { field: "update" }),
  event("rebuilt", { rescue: "p-1", row: 4 }, "rb-1", "Priya Raman"),
  event("rescue_brought_in", { rescue: "p-1", name: "Invoice Coding Assistant", pieces: 7, files: 1 }, null, "Priya Raman"),
  event("rescue_brought_in_again", { rescue: "p-1", name: "Invoice Coding Assistant", pieces: 1, files: 3, replaced: 7 }, null, "Priya Raman"),
  event("rescue_started", { rescue: "p-1", week1: "2026-11-12", owner: "Priya Raman" }, null, "Priya Raman"),
  event("rescue_owner_changed", { rescue: "p-1", week: 2, from: "Priya Raman", to: "Dele Adeyemi" }, null, null),
  event("rescue_set_aside", { rescue: "p-1", reason: "The vendor shut it down" }, null, "Priya Raman"),
  event("company_saved", null, null, null),
  event("person_saved", { name: "Grace Lindqvist", can_sign: true }, null, null),
  event("person_saved", { name: "Grace Lindqvist", can_sign: false }, null, null),
  event("person_changed", { from: "Tomas Herera", to: "Tomás Herrera", role: "Finance Analyst", receipts: ["r-1"] }, null, null),
  event("person_changed", { from: "Tomás Herrera", to: "Tomás Herrera", role: "Senior Analyst" }, null, null),
  event("person_left", { name: "Mei Tanaka" }, null, null),
  event("person_back", { name: "Mei Tanaka" }, null, null),
  event("policy_changed", { from: "standard", to: "strict" }, null, "Priya Raman"),
  event("sharing_on", { url: "http://192.168.1.20:3001" }, null, null),
  event("sharing_off", {}, null, null),
  event("desk_restored", { from: "desk-2026-11-10.db", safety_copy: "desk-before-restore.db" }, null, null),
  event("something_new", null, null, null),
];

test("every event has a sentence, in a filter group, with nothing left blank", () => {
  const groups = new Set(GROUPS.map((group) => group.id));
  for (const line of markRepeats(EVERY).map((entry) => sentenceFor(entry, names))) {
    expect(line.text, line.text).not.toMatch(/undefined|null|NaN|\[object|—|  /);
    expect(line.text, line.text).toMatch(/[.!?]$/);
    expect(groups.has(line.group)).toBe(true);
  }
  expect(groupOf("stamped")).toBe("signed");
  expect(groupOf("something_new")).toBe("settings");
});

test("the sentences say what happened, plainly", () => {
  const say = (entry: LoggedEvent, self = false) => sentenceFor(entry, names, self).text;
  expect(say(EVERY[0])).toBe("Tomás Herrera made “Holiday demand forecast”.");
  expect(say(EVERY[0], true)).toBe("Tomás Herrera made it.");
  expect(say(EVERY[4])).toBe("“Holiday demand forecast” was filed as financial forecasts instead of internal briefings. Its risk tier went from low to high.");
  expect(say(EVERY[7])).toBe("Tomás Herrera withdrew “Holiday demand forecast” before anyone signed it. Their reason: Wrong quarter.");
  expect(say(EVERY[12])).toBe("Inkfast rebuilt “Invoice batch” from the Invoice Coding Assistant pilot's log, row 4.");
  expect(say(EVERY[15])).toBe("Priya Raman started the rescue of the Invoice Coding Assistant pilot. Week 1 starts Nov 12, 2026.");
  const repeated = markRepeats(EVERY);
  expect(say(repeated[19])).toBe("Grace Lindqvist was added to the desk as a named approver.");
  expect(say(repeated[20])).toBe("Grace Lindqvist isn't a named approver any more.");
  const decision: Names = { ...names, receipts: new Map([["r-9", { title: "Go or no-go: Invoice Coding Assistant", rebuilt: false, decision: true }]]) };
  expect(sentenceFor(event("made", null, "r-9", "Ada Brennan"), decision).text).toBe("Ada Brennan wrote “Go or no-go: Invoice Coding Assistant”.");
  expect(say(EVERY[21])).toBe("Tomas Herera is Tomás Herrera now. One unsigned receipt took the new name.");
  // A link goes to what it's about, never to a page about something private.
  expect(sentenceFor(EVERY[0], names).link).toEqual({ href: "/receipts/r-1", label: "Holiday demand forecast" });
  expect(sentenceFor(EVERY[0], names, true).link).toBeUndefined();
  expect(sentenceFor(EVERY[13], names).link).toEqual({ href: "/rescue/p-1", label: "the Invoice Coding Assistant rescue" });
});

test("the spreadsheet quotes what needs quoting and never starts a cell with a formula", () => {
  const sheet = historyCsv([
    { seq: 1, at: "x", who: "=1+1", group: "made", text: "A, b", day: "Nov 5, 2026", time: "9:05 AM", link: { href: "/", label: "@SUM(A1)" } },
    { seq: 2, at: "x", who: null, group: "settings", text: 'He said "go"', day: "Nov 5, 2026", time: "9:06 AM" },
  ]);
  expect(sheet).toBe('Date,Time,Who,What happened,About\r\n"Nov 5, 2026",9:05 AM,\'=1+1,"A, b",\'@SUM(A1)\r\n"Nov 5, 2026",9:06 AM,,"He said ""go""",\r\n');
});
