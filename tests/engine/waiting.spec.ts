import { expect, test } from "@playwright/test";
import { closeAll, demoDb } from "../../src/engine/datasets";
import { activePreset, readAll } from "../../src/engine/desk";
import { listPeople } from "../../src/engine/records";
import { waitingFor, waitingOn, waitingWords } from "../../src/lib/waiting";
import type { Receipt } from "../../src/lib/types";

// "Waiting on me": what each person at Larkmoor has to sign, fix or take forward. It only sorts the desk.
test.beforeEach(() => closeAll());
test.afterEach(() => closeAll());

const larkmoor = () => {
  const db = demoDb();
  return { all: readAll(db), people: listPeople(db), preset: activePreset(db) };
};
const ids = (list: Receipt[]) => list.map((receipt) => receipt.id).sort();

test("work to sign goes to whoever policy lets sign it, a fix to its owner, and a next step to its owner", () => {
  const { all, people, preset } = larkmoor();
  const grace = waitingOn(all, "Grace Lindqvist", people, preset);
  expect(ids(grace.sign)).toEqual(["r-1039", "r-1040"]);
  expect(grace.fix).toEqual([]);
  expect(grace.next).toEqual([]);

  const ben = waitingOn(all, "Ben Aldous", people, preset);
  expect(ben.sign).toEqual([]);
  expect(ids(ben.fix)).toEqual(["r-1041"]);
  expect(ids(ben.next)).toEqual(["r-1032", "r-1037", "r-1038"]);

  // Someone with nothing to do, and a name that isn't on the desk, both get nothing.
  expect(waitingOn(all, "Mei Tanaka", people, preset)).toEqual({ sign: [], fix: [], next: [] });
  expect(waitingOn(all, "Nobody Here", people, preset)).toEqual({ sign: [], fix: [], next: [] });
  expect(waitingOn(all, "", people, preset)).toEqual({ sign: [], fix: [], next: [] });
});

test("rebuilt pilot work, withdrawn work and someone else's fix are never waiting on you", () => {
  const { all, people, preset } = larkmoor();
  const rebuilt = all.find((receipt) => receipt.provenance === "rebuilt")!;
  expect(waitingFor(rebuilt, "Priya Raman", people, preset)).toBeNull();

  const signed = all.find((receipt) => receipt.id === "r-1038")!;
  expect(waitingFor(signed, "Ben Aldous", people, preset)).toBe("next");
  const withdrawn = { ...signed, status: "withdrawn", withdrawn: { reason: "Sent in error", by: "Ben Aldous", at: "2026-11-06T10:00:00Z" } } as Receipt;
  expect(waitingFor(withdrawn, "Ben Aldous", people, preset)).toBeNull();

  const fix = all.find((receipt) => receipt.id === "r-1041")!;
  expect(waitingFor(fix, "Dele Adeyemi", people, preset)).toBeNull();
});

test("the line says what's waiting in plain words, and says so when nothing is", () => {
  const { all, people, preset } = larkmoor();
  expect(waitingWords(waitingOn(all, "Grace Lindqvist", people, preset), "Grace Lindqvist")).toBe("Waiting on Grace Lindqvist this week: 2 to sign.");
  expect(waitingWords(waitingOn(all, "Ben Aldous", people, preset), "Ben Aldous")).toBe("Waiting on Ben Aldous this week: 1 to fix and 3 next steps to take.");
  expect(waitingWords(waitingOn(all, "Priya Raman", people, preset), "Priya Raman")).toBe("Waiting on Priya Raman this week: 2 to sign and 3 next steps to take.");
  expect(waitingWords(waitingOn(all, "Mei Tanaka", people, preset), "Mei Tanaka")).toBe("Nothing this week is waiting on Mei Tanaka.");
});
