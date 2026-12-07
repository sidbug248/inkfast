import { expect, test } from "@playwright/test";
import { dayAfter, exceptionable, exceptionOn, exceptionsOf, outcomeOf, tallyOf, tallyWords } from "../../src/lib/outcome";
import type { Addendum, Check, Receipt } from "../../src/lib/types";

// Five labels, worked out on read. A pass needs evidence; missing evidence is unknown, never a pass. An approved
// exception holds through its last day and is a fail after, until someone renews it.
const signed = (checks: Check[], approval: Record<string, unknown> = {}, addenda: Addendum[] = []) =>
  ({ status: "stamped", approved_by: { name: "Ada Brennan", at: "2026-11-20T15:00:00.000Z", ...approval }, checks, addenda }) as unknown as Receipt;
const open = (checks: Check[]) => ({ status: "waiting", approved_by: null, checks }) as unknown as Receipt;
const renewal = (until: string, at = "2027-01-01T15:00:00.000Z", check?: string): Addendum => ({ field: "exception_renewed", value: { until, ...(check ? { check } : {}), private: false }, by: "Grace Lindqvist", at, hash: "0".repeat(64) });

test("a pass needs evidence: passed with nothing attached is unknown, and so is a check that wasn't run", () => {
  const receipt = open([]);
  expect(outcomeOf({ name: "Totals", result: "passed", by: "Ada" }, receipt, "2026-11-20")).toEqual({ outcome: "unknown", why: "It's marked passed, but no evidence is attached, so it counts as unknown." });
  expect(outcomeOf({ name: "Totals", result: "passed", by: "Ada", evidence: [{ name: "till.csv", sha256: "a".repeat(64), size: 3, by: "Ada", at: "2026-11-20T15:00:00.000Z" }] }, receipt, "2026-11-20").outcome).toBe("pass");
  expect(outcomeOf({ name: "Totals", result: "passed", by: "an agent", claimed: true }, receipt, "2026-11-20").outcome).toBe("unknown");
  expect(outcomeOf({ name: "Totals", result: "not_run", by: "Ada" }, receipt, "2026-11-20").outcome).toBe("unknown");
  expect(outcomeOf({ name: "Totals", result: "failed", by: "Ada" }, receipt, "2026-11-20").outcome).toBe("fail");
  expect(outcomeOf({ name: "Allergens", result: "not_applicable", by: "Ada" }, receipt, "2026-11-20").outcome).toBe("not_applicable");
});


test("any check that's Fail or Unknown can be approved as an exception: it holds through its last day, then it's a fail", () => {
  const rye: Check = { name: "Rye margin", result: "failed", by: "Ada" };
  const totals: Check = { name: "Totals", result: "passed", by: "Ada" };
  const notRun: Check = { name: "Allergens", result: "not_run", by: "Ada" };
  const chosen = [
    { check: "Rye margin", reason: "Flour price changes in January.", until: "2026-12-31" },
    { check: "Totals", reason: "Added by hand.", until: "2027-01-15" },
    { check: "Allergens", reason: "Same recipe as last year.", until: "2026-12-01" },
  ];
  const receipt = signed([rye, totals, notRun], { exceptions: chosen });
  expect(outcomeOf(rye, receipt, "2026-11-20").outcome).toBe("exception");
  expect(outcomeOf(totals, receipt, "2027-01-15").outcome).toBe("exception");
  expect(outcomeOf(notRun, receipt, "2026-12-01").outcome).toBe("exception");
  expect(outcomeOf(rye, receipt, "2027-01-01")).toEqual({ outcome: "fail", why: "The approved exception ran out, so this counts as a fail until someone renews it." });
  expect(outcomeOf(notRun, receipt, "2026-12-02").outcome).toBe("fail");
  expect(exceptionOn(receipt, "Totals", "2026-11-20")).toEqual({ check: "Totals", until: "2027-01-15", current: true, signer: "Ada Brennan", reason: "Added by hand.", renewals: [] });
  // A renewal names its check, and only that check moves on.
  const renewed = signed([rye, totals, notRun], { exceptions: chosen }, [renewal("2027-03-31", "2027-01-02T15:00:00.000Z", "Rye margin")]);
  expect(exceptionOn(renewed, "Rye margin", "2027-01-10")).toMatchObject({ until: "2027-03-31", current: true });
  expect(exceptionOn(renewed, "Allergens", "2027-01-10")).toMatchObject({ until: "2026-12-01", current: false });
  // An exception on open work, or on a check that isn't on the receipt, is nothing.
  expect(exceptionsOf({ ...receipt, status: "waiting" } as Receipt, "2026-11-20")).toEqual([]);
  expect(exceptionsOf(signed([rye], { exceptions: [{ check: "Gone", reason: "x", until: "2026-12-31" }] }), "2026-11-20")).toEqual([]);
});

test("which checks a signer may approve as exceptions, and which ones stop a signature unless they are", () => {
  const checks: Check[] = [
    { name: "Rye margin", result: "failed", by: "Ada" },
    { name: "Totals", result: "passed", by: "Ada" },
    { name: "Allergens", result: "not_run", by: "Ada" },
    { name: "Invoice", result: "passed", by: "Ada", evidence: [{ url: "https://example.com", by: "Ada", at: "2026-11-20T15:00:00.000Z" }] },
    { name: "Gluten", result: "not_applicable", by: "Ada" },
  ];
  expect(exceptionable(checks)).toEqual([
    { name: "Rye margin", outcome: "fail", blocking: true },
    { name: "Totals", outcome: "unknown", blocking: false },
    { name: "Allergens", outcome: "unknown", blocking: true },
  ]);
  // Two checks with one name can't be told apart, so neither can be an exception.
  expect(exceptionable([{ name: "Totals", result: "failed", by: "Ada" }, { name: "Totals", result: "failed", by: "Sam" }])).toEqual([]);
  expect(exceptionable({ missing: true, reason: "None." })).toEqual([]);
});

test("the tally counts every label, in its own order", () => {
  const checks: Check[] = [
    { name: "A", result: "passed", by: "Ada", evidence: [{ url: "https://example.com", by: "Ada", at: "2026-11-20T15:00:00.000Z" }] },
    { name: "B", result: "passed", by: "Ada" },
    { name: "C", result: "not_applicable", by: "Ada" },
    { name: "D", result: "failed", by: "Ada" },
  ];
  const tally = tallyOf(signed(checks, { exceptions: [{ check: "D", reason: "Known gap.", until: "2026-12-31" }] }), "2026-11-20");
  expect(tally).toEqual({ pass: 1, fail: 0, exception: 1, not_applicable: 1, unknown: 1 });
  expect(tallyWords(tally)).toBe("1 pass, 1 approved exception, 1 not applicable, 1 unknown");
  expect(tallyWords({ pass: 0, fail: 2, exception: 0, not_applicable: 0, unknown: 3 })).toBe("2 fail, 3 unknown");
  expect(dayAfter("2026-12-31")).toBe("2027-01-01");
  expect(dayAfter("2026-11-20", 365)).toBe("2027-11-20");
});
