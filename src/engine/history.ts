import { TEST_KIND } from "@/lib/policies";
// What the History screen and its download read. Runs only on the server, and only ever reads the log.
import type { DatabaseSync } from "node:sqlite";
import { GROUPS, isGroup, markRepeats, newestFirst, sentenceFor, type Group, type HistoryDay, type LoggedEvent, type Names } from "@/lib/history";
import { waitingFor } from "@/lib/waiting";
import { dayIn, weekOf, type Week } from "@/lib/week";
import { getSetting, listEvents, listReceipts, listRescues, eventsFor } from "./records";
import { readAll } from "./desk";
import { deskContext } from "./view";

const DAY = 86400000;
const shift = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);

function namesOn(db: DatabaseSync): Names {
  const receipts = new Map(listReceipts(db).map((row) => [row.doc.id, { title: row.doc.work.title, rebuilt: row.doc.provenance === "rebuilt", decision: !!row.doc.work.decides, test: row.doc.work.kind === TEST_KIND }]));
  const rescues = new Map(listRescues(db).map((row) => [row.doc.id, row.doc.pilot.name]));
  // Larkmoor's sample rescue lives in its settings rather than in the rescues table.
  const sample = getSetting<{ pilot?: { name?: string } }>(db, "rescue");
  if (sample?.pilot?.name) rescues.set("sample", sample.pilot.name);
  return { receipts, rescues };
}

const timeIn = (instant: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(instant));

/**
 * One week of the log, newest first, grouped by day, as plain sentences. The week is the one Home shows unless
 * another is asked for. Who and what narrow it; neither changes anything.
 */
export function historyFacts(asked: { week?: string; who?: string; what?: string; tests?: string; waiting?: string }) {
  const { db, company, now, sample, preset, people: desk } = deskContext();
  const zone = company.time_zone;
  const current = getSetting<Week>(db, "week") ?? weekOf(now, zone);
  const valid = typeof asked.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked.week) && !Number.isNaN(Date.parse(`${asked.week}T12:00:00Z`));
  const picked = valid ? weekOf(`${asked.week}T12:00:00Z`, "UTC") : current;
  // Larkmoor's week ends on its Friday. Any other week asked for runs Monday to Sunday.
  const week = picked.start === current.start ? current : picked;
  const isCurrent = week.start === current.start;

  const names = namesOn(db);
  // Test receipts are left out unless someone asks to see them, so trying Inkfast never clutters the record.
  const tests = asked.tests === "1";
  const all = markRepeats(listEvents(db)).map((event) => ({ ...sentenceFor(event, names), receipt: event.receipt_id }));
  const every = tests ? all : all.filter((line) => !line.test);
  const inWeek = every.filter((line) => {
    const day = dayIn(line.at, zone);
    return day >= week.start && day <= week.end;
  });
  const people = [...new Set(inWeek.map((line) => line.who).filter((who): who is string => !!who))].sort((a, b) => a.localeCompare(b));
  const who = typeof asked.who === "string" && people.includes(asked.who) ? asked.who : "";
  const what: Group | "" = isGroup(asked.what) ? asked.what : "";
  // Waiting on: only what happened to receipts that are waiting on this person now, to sign, to fix or to take the next step.
  const waitingNames = desk.map((person) => person.name);
  const waiting = typeof asked.waiting === "string" && waitingNames.includes(asked.waiting) ? asked.waiting : "";
  const theirs = waiting ? new Set(readAll(db).filter((receipt) => waitingFor(receipt, waiting, desk, preset)).map((receipt) => receipt.id)) : null;
  const shown = inWeek.filter((line) => (!who || line.who === who) && (!what || line.group === what) && (!theirs || (!!line.receipt && theirs.has(line.receipt)))).sort(newestFirst);

  const days: HistoryDay[] = [];
  for (const line of shown) {
    const day = dayIn(line.at, zone);
    const last = days.at(-1);
    const timed = { ...line, time: timeIn(line.at, zone) };
    if (last?.day === day) last.lines.push(timed);
    else days.push({ day, lines: [timed] });
  }

  const earliest = every.reduce<string | null>((first, line) => {
    const day = dayIn(line.at, zone);
    return !first || day < first ? day : first;
  }, null);
  const earlier = earliest && earliest < week.start ? weekOf(`${shift(week.start, -7)}T12:00:00Z`, "UTC").start : null;
  const later = isCurrent ? null : shift(week.start, 7) >= current.start ? "" : shift(week.start, 7);

  const hiddenTests = tests ? 0 : all.filter((line) => line.test).filter((line) => {
    const day = dayIn(line.at, zone);
    return day >= week.start && day <= week.end;
  }).length;
  return { company, sample, week, isCurrent, days, total: inWeek.length, count: shown.length, people, who, what, waiting, waitingNames, earlier, later, groups: GROUPS, tests, hiddenTests };
}

/** The short history at the bottom of one receipt: everything the log holds about it, oldest first. */
export function receiptHistory(db: DatabaseSync, id: string, timeZone: string) {
  const names = namesOn(db);
  return eventsFor(db, id)
    .map((event) => ({ ...sentenceFor(event as LoggedEvent, names, true), day: dayIn(event.at, timeZone), time: timeIn(event.at, timeZone) }))
    .sort((a, b) => -newestFirst(a, b));
}
