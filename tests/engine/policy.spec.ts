import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { closeAll, demoDb, deskDb } from "../../src/engine/datasets";
import { addAfterSigning, choosePolicy, createReceipt, editReceipt, newId, readAll, readReceipt, recheckReceipt, Refused, stampReceipt, withdrawReceipt, type Draft } from "../../src/engine/desk";
import { getReceipt, getSalts, savePerson } from "../../src/engine/records";
import { presetById } from "../../src/lib/policies";
import { levelFor, movesBetween, signingProblem, tierFor } from "../../src/lib/policy";
import { isGap, type Receipt, type RiskTier } from "../../src/lib/types";

// Cleanup deletes only the folder built here, never a value read back from the environment.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `policy-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function desk() {
  const db = deskDb();
  savePerson(db, { name: "Ana Ruiz", role: "Finance Analyst", can_sign: false });
  savePerson(db, { name: "Sam Cole", role: "Finance Director", can_sign: true });
  savePerson(db, { name: "Lee Park", role: "Marketing", can_sign: false });
  return db;
}

const draft = (overrides: Record<string, unknown> = {}) =>
  ({
    title: "Q4 forecast",
    summary: "A forecast.",
    kind: "financial_forecast",
    team: "Finance",
    made_by: { name: "Ana Ruiz" },
    made_with: [{ tool: "Claude" }],
    sources: [{ title: "Ledger", url: "https://example.com/ledger", checked: true, checked_by: "Ana Ruiz", private: false }],
    checks: [{ name: "Totals tie out", result: "passed", by: "Ana Ruiz" }],
    cost: { total_usd: 12.5, private: false },
    ...overrides,
  }) as unknown as Draft;

const next = { action: "Share it", owner: "Ana Ruiz", by: "2026-12-01" };
const tierOf = (r: Receipt) => r.risk_tier as RiskTier;

async function refusal(work: () => unknown) {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(Refused);
    return error as Refused;
  }
  throw new Error("Expected a refusal, and it went through.");
}

test.describe("the tier belongs to policy", () => {
  for (const [field, value] of [
    ["risk_tier", { level: "low", set_by: "policy", policy: "standard", rule: "x" }],
    ["tier", "low"],
    ["level", "low"],
    ["set_by", "agent"],
    ["policy", "light"],
    ["status", "stamped"],
    ["stamp", { digest: "x" }],
    ["approved_by", { name: "Sam Cole", at: "2026-11-08T10:00:00Z" }],
    ["id", "r-mine"],
    ["created_at", "2020-01-01T00:00:00Z"],
    ["provenance", "rebuilt"],
    ["spec_version", "9"],
    ["surprise", true],
  ] as const) {
    test(`a request that sets ${field} is refused, out loud, not quietly dropped`, async () => {
      const db = desk();
      const refused = await refusal(() => createReceipt(db, draft({ [field]: value })));
      expect(refused.status).toBe(422);
      expect(refused.fields[field]).toBeTruthy();
      expect(readAll(db)).toHaveLength(0);
    });
  }

  test("a receipt can't set its own budget and silence the spend alert", async () => {
    const db = desk();
    const refused = await refusal(() => createReceipt(db, draft({ cost: { total_usd: 500, budget_usd: 1e9, private: false } })));
    expect(refused.fields.cost).toMatch(/Policy sets the budget/);
  });

  test("an unknown kind is refused, so it can't fall back to a tier of its own", async () => {
    const db = desk();
    const refused = await refusal(() => createReceipt(db, draft({ kind: "totally_harmless" })));
    expect(refused.fields.kind).toBeTruthy();
  });

  test("and if one ever reaches a read, it gets the most checking, never the least", () => {
    expect(levelFor("never_heard_of_it", presetById("light"))).toBe("high");
    expect(tierFor("never_heard_of_it", presetById("standard")).set_by).toBe("policy");
  });

  test("the tier comes from the kind and the active policy", () => {
    const db = desk();
    const receipt = createReceipt(db, draft());
    expect(tierOf(receipt)).toEqual({ level: "high", set_by: "policy", policy: "standard", rule: "Financial forecasts are high risk." });
    expect((receipt.cost as { budget_usd: number }).budget_usd).toBe(200);
  });

  test("nothing about the tier is stored on open work", () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    const { doc } = getReceipt(db, id)!;
    expect(doc.risk_tier).toBeUndefined();
    expect(doc.status).toBeUndefined();
    expect((doc.cost as { budget_usd?: number }).budget_usd).toBeUndefined();
  });

  test("changing policy moves open work, and leaves signed work under the tier it was signed with", () => {
    const db = desk();
    const open = createReceipt(db, draft({ kind: "social_copy" }));
    const signed = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
    expect(tierOf(readReceipt(db, open.id)!).level).toBe("low");

    choosePolicy(db, "strict");
    expect(tierOf(readReceipt(db, open.id)!).level).toBe("medium");
    expect((readReceipt(db, open.id)!.cost as { budget_usd: number }).budget_usd).toBe(50);
    expect(tierOf(readReceipt(db, signed.id)!).policy).toBe("standard");
    expect((readReceipt(db, signed.id)!.cost as { budget_usd: number }).budget_usd).toBe(200);
    expect(recheckReceipt(db, signed.id)).toEqual({ ok: true, changed: [] });
  });

  test("renaming work to a lower kind is refused, and raising it is fine", async () => {
    const db = desk();
    const receipt = createReceipt(db, draft());
    const refused = await refusal(() => editReceipt(db, receipt.id, draft({ kind: "social_copy" }), 1));
    expect(refused.fields.kind).toMatch(/can't lower/);
    expect(tierOf(readReceipt(db, receipt.id)!).level).toBe("high");

    const low = createReceipt(db, draft({ kind: "social_copy" }));
    const raised = editReceipt(db, low.id, draft({ kind: "pricing_change" }), 1);
    expect(tierOf(raised).level).toBe("high");
  });

  test("the policy can only be one of the three presets", async () => {
    const db = desk();
    expect((await refusal(() => choosePolicy(db, "anything-goes"))).status).toBe(422);
    expect(readAll(db)).toHaveLength(0);
  });

  test("moves are worked out for open work, in plain tiers", () => {
    const open = [
      { id: "a", title: "Newsletter", kind: "customer_newsletter" },
      { id: "b", title: "Forecast", kind: "financial_forecast" },
    ];
    expect(movesBetween(open, presetById("standard"), presetById("light"))).toEqual([
      { id: "a", title: "Newsletter", from: "medium", to: "low" },
      { id: "b", title: "Forecast", from: "high", to: "medium" },
    ]);
  });
});

test.describe("status comes from the facts", () => {
  test("a failed check means it needs a fix, and it has to say who fixes it", async () => {
    const db = desk();
    const checks = [{ name: "Totals tie out", result: "failed", by: "Ana Ruiz", note: "Off by $40." }];
    const refused = await refusal(() => createReceipt(db, draft({ checks })));
    expect(refused.fields.next_owner).toBeTruthy();
    const receipt = createReceipt(db, draft({ checks, next: { action: "Fix the total", owner: "Ana Ruiz", by: "2026-12-01" } }));
    expect(receipt.status).toBe("needs_fix");
  });

  test("a check nobody ran stops a signature too", () => {
    const db = desk();
    const receipt = createReceipt(db, draft({ checks: [{ name: "Legal", result: "not_run", by: "Ana Ruiz" }], next }));
    expect(receipt.status).toBe("needs_fix");
  });

  test("an unchecked source stops high-tier work, but not medium, under Standard", () => {
    const db = desk();
    const sources = [{ title: "Ledger", checked: false, private: false }];
    expect(createReceipt(db, draft({ sources, next })).status).toBe("needs_fix");
    expect(createReceipt(db, draft({ sources, kind: "market_research" })).status).toBe("waiting");
  });

  test("low-tier work under Light is simply recorded, and a tighter policy brings it back", () => {
    const db = desk();
    choosePolicy(db, "light");
    const receipt = createReceipt(db, draft({ kind: "social_copy" }));
    expect(receipt.status).toBe("recorded");
    choosePolicy(db, "standard");
    expect(readReceipt(db, receipt.id)!.status).toBe("waiting");
  });

  test("fixing what's wrong moves it from needs a fix to waiting", () => {
    const db = desk();
    const receipt = createReceipt(db, draft({ checks: [{ name: "Totals", result: "failed", by: "Ana Ruiz" }], next }));
    const fixed = editReceipt(db, receipt.id, draft({ checks: [{ name: "Totals", result: "passed", by: "Ana Ruiz" }] }), 1);
    expect(fixed.status).toBe("waiting");
  });
});

test.describe("what a receipt will accept", () => {
  test("links must be web addresses, so a script can't hide in one", async () => {
    const db = desk();
    expect((await refusal(() => createReceipt(db, draft({ output_url: "javascript:alert(1)" })))).fields.output_url).toBeTruthy();
    expect((await refusal(() => createReceipt(db, draft({ sources: [{ title: "x", url: "javascript:alert(1)", checked: false, private: false }] })))).fields.sources).toBeTruthy();
    expect((await refusal(() => createReceipt(db, draft({ output_url: "data:text/html,hi" })))).fields.output_url).toBeTruthy();
  });

  test("a missing cost is recorded as missing, not as zero", () => {
    const db = desk();
    const receipt = createReceipt(db, draft({ cost: { missing: true, reason: "Not known yet." } }));
    expect(isGap(receipt.cost)).toBe(true);
  });

  test("a negative or non-numeric cost is refused", async () => {
    const db = desk();
    expect((await refusal(() => createReceipt(db, draft({ cost: { total_usd: -1, private: false } })))).fields.cost_total).toBeTruthy();
    expect((await refusal(() => createReceipt(db, draft({ cost: { total_usd: "12", private: false } })))).fields.cost_total).toBeTruthy();
    expect((await refusal(() => createReceipt(db, draft({ cost: { total_usd: Number.NaN, private: false } })))).fields.cost_total).toBeTruthy();
  });

  test("a checked source says who checked it", async () => {
    const db = desk();
    const refused = await refusal(() => createReceipt(db, draft({ sources: [{ title: "x", checked: true, private: false }] })));
    expect(refused.fields.sources).toMatch(/who checked/);
  });

  test("ids are long and random, so verify links can't be counted through", () => {
    const ids = new Set(Array.from({ length: 200 }, newId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^r-[a-z2-7]{16}$/);
  });

  test("two people editing at once: the second is told, and nothing is lost", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    editReceipt(db, id, draft({ title: "First edit" }), 1);
    const refused = await refusal(() => editReceipt(db, id, draft({ title: "Second edit" }), 1));
    expect(refused.status).toBe(409);
    expect(readReceipt(db, id)!.work.title).toBe("First edit");
  });

  test("a withdrawal needs a reason, then shows as withdrawn, unsigned, and stops further changes", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    expect((await refusal(() => withdrawReceipt(db, id, { by: "Ana Ruiz" }))).fields.reason).toBeTruthy();
    const gone = withdrawReceipt(db, id, { reason: "Filed under the wrong kind.", by: "Ana Ruiz" });
    expect(gone.status).toBe("withdrawn");
    expect(gone.stamp).toBeNull();
    expect((await refusal(() => stampReceipt(db, id, { approver: "Sam Cole", next }))).status).toBe(409);
    expect((await refusal(() => editReceipt(db, id, draft(), 1))).status).toBe(409);
  });
});

test.describe("signing", () => {
  test("a named approver signs high-risk work, and the whole receipt seals and checks", () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    const stamped = stampReceipt(db, id, { approver: "Sam Cole", next });
    expect(stamped.status).toBe("stamped");
    expect(stamped.approved_by).toMatchObject({ name: "Sam Cole", role: "Finance Director" });
    expect(stamped.stamp?.mark).toBe("S. Cole");
    expect(stamped.stamp?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(recheckReceipt(db, id)).toEqual({ ok: true, changed: [] });
  });

  test("real salts are random: signing the same work twice shares no hash", () => {
    const db = desk();
    const a = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
    const b = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
    const saltsA = getSalts(db, a.id);
    const saltsB = getSalts(db, b.id);
    expect(saltsA.cost).toMatch(/^[a-f0-9]{32}$/);
    expect(saltsA.cost).not.toBe(saltsB.cost);
    expect(a.stamp?.fields?.cost).not.toBe(b.stamp?.fields?.cost);
  });

  test("Larkmoor's fixed demo salt is not used on the real desk", () => {
    const db = desk();
    const stamped = stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });
    const demo = readFileSync("src/engine/desk.ts", "utf8");
    expect(demo).not.toContain("demoSalt");
    expect(getSalts(db, stamped.id).header).toHaveLength(32);
  });

  for (const [what, input, field] of [
    ["no approver", { next }, "approver"],
    ["an approver not on the list", { approver: "Nobody Known", next }, "approver"],
    ["someone who isn't a named approver, on high-risk work", { approver: "Lee Park", next }, "approver"],
    ["no choice about what happens next", { approver: "Sam Cole" }, "next_choice"],
    ["an empty next action", { approver: "Sam Cole", next: { ...next, action: "  " } }, "next_action"],
    ["no owner for what happens next", { approver: "Sam Cole", next: { ...next, owner: "" } }, "next_owner"],
    ["an owner not on the list", { approver: "Sam Cole", next: { ...next, owner: "Nobody Known" } }, "next_owner"],
    ["a date that doesn't exist", { approver: "Sam Cole", next: { ...next, by: "2026-02-31" } }, "next_by"],
  ] as const) {
    test(`a stamp with ${what} is refused, and nothing is signed`, async () => {
      const db = desk();
      const { id } = createReceipt(db, draft());
      const refused = await refusal(() => stampReceipt(db, id, input));
      expect(refused.status).toBe(422);
      expect(refused.fields[field]).toBeTruthy();
      expect(readReceipt(db, id)!.status).toBe("waiting");
      expect(readReceipt(db, id)!.stamp).toBeNull();
    });
  }

  test("a step with no date signs, and keeps no date", () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    const stamped = stampReceipt(db, id, { approver: "Sam Cole", next: { ...next, by: "" } });
    expect(stamped.status).toBe("stamped");
    expect(stamped.next).toEqual({ action: next.action, owner: next.owner });
    expect(recheckReceipt(db, id)).toEqual({ ok: true, changed: [] });
  });

  test("under Standard, medium-risk work can't be signed by the person who made it", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft({ kind: "market_research" }));
    expect((await refusal(() => stampReceipt(db, id, { approver: "Ana Ruiz", next }))).fields.approver).toMatch(/other than the maker/);
    expect(stampReceipt(db, id, { approver: "Lee Park", next }).status).toBe("stamped");
  });

  test("under Standard, low-risk work is signed by its maker", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft({ kind: "social_copy" }));
    expect((await refusal(() => stampReceipt(db, id, { approver: "Lee Park", next }))).fields.approver).toMatch(/maker signs/);
    expect(stampReceipt(db, id, { approver: "Ana Ruiz", next }).status).toBe("stamped");
  });

  test("the server refuses work with a failed check, whatever the screen offered", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft({ checks: [{ name: "Totals", result: "failed", by: "Ana Ruiz", note: "Off by $40." }], next }));
    const refused = await refusal(() => stampReceipt(db, id, { approver: "Sam Cole", next }));
    expect(refused.fields.blockers).toContain("Off by $40.");
  });

  test("high-risk work can't be signed with a source nobody checked", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft({ sources: [{ title: "Ledger", checked: false, private: false }], next }));
    const refused = await refusal(() => stampReceipt(db, id, { approver: "Sam Cole", next }));
    expect(refused.fields.blockers).toContain("Ledger");
  });

  test("signing twice is refused, and the first signature stands", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    const first = stampReceipt(db, id, { approver: "Sam Cole", next });
    expect((await refusal(() => stampReceipt(db, id, { approver: "Sam Cole", next: { ...next, action: "Other" } }))).status).toBe(409);
    expect(readReceipt(db, id)!.stamp?.digest).toBe(first.stamp?.digest);
  });

  test("a stamped receipt refuses edits", async () => {
    const db = desk();
    const { id } = createReceipt(db, draft());
    stampReceipt(db, id, { approver: "Sam Cole", next });
    expect((await refusal(() => editReceipt(db, id, draft({ title: "Changed" }), 2))).status).toBe(409);
  });

  test("a rebuilt receipt can't be signed or edited from here", async () => {
    const db = demoDb();
    expect((await refusal(() => stampReceipt(db, "rb-201", { approver: "Grace Lindqvist", next: { action: "x", owner: "Grace Lindqvist", by: "2026-12-01" } }))).status).toBe(409);
    expect((await refusal(() => editReceipt(db, "rb-201", draft(), 1))).status).toBe(409);
  });

  test("the policy's signature rules hold for a named person", () => {
    const people = [{ name: "A", can_sign: true }, { name: "B", can_sign: false }];
    const receipt = { work: { made_by: { name: "A" } }, risk_tier: { level: "high" } } as unknown as Receipt;
    expect(signingProblem(receipt, "A", people, presetById("standard"))).toBeNull();
    expect(signingProblem(receipt, "B", people, presetById("standard"))).toMatch(/named approver/);
    expect(signingProblem(receipt, "C", people, presetById("standard"))).toMatch(/isn't on your list/);
  });
});

test.describe("adding after signing", () => {
  const signed = (db: ReturnType<typeof desk>) => stampReceipt(db, createReceipt(db, draft()).id, { approver: "Sam Cole", next });

  test("an outcome added later doesn't disturb what was signed, and the recheck still passes", () => {
    const db = desk();
    const receipt = signed(db);
    const addendum = addAfterSigning(db, receipt.id, { field: "outcome", value: { type: "number", summary: "Forecast within 2 percent." }, by: "Sam Cole" });
    const after = readReceipt(db, receipt.id)!;
    expect(after.outcome).toBeNull();
    expect(after.addenda).toEqual([addendum]);
    expect(after.stamp?.digest).toBe(receipt.stamp?.digest);
    expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });
  });

  test("a chain of additions still checks", () => {
    const db = desk();
    const receipt = signed(db);
    addAfterSigning(db, receipt.id, { field: "outcome", value: { type: "number", summary: "First." }, by: "Sam Cole" });
    addAfterSigning(db, receipt.id, { field: "cost", value: { tokens: 40 }, by: "Sam Cole" });
    expect(readReceipt(db, receipt.id)!.addenda).toHaveLength(2);
    expect(recheckReceipt(db, receipt.id)).toEqual({ ok: true, changed: [] });
  });

  test("only outcome and cost can be added, only by someone on the list, only to signed work", async () => {
    const db = desk();
    const receipt = signed(db);
    expect((await refusal(() => addAfterSigning(db, receipt.id, { field: "next", value: next, by: "Sam Cole" }))).status).toBe(422);
    expect((await refusal(() => addAfterSigning(db, receipt.id, { field: "outcome", value: { type: "number", summary: "x" }, by: "Nobody" }))).status).toBe(422);
    expect((await refusal(() => addAfterSigning(db, receipt.id, { field: "cost", value: { total_usd: 1, budget_usd: 1e9 }, by: "Sam Cole" }))).status).toBe(422);
    const open = createReceipt(db, draft());
    expect((await refusal(() => addAfterSigning(db, open.id, { field: "outcome", value: { type: "number", summary: "x" }, by: "Sam Cole" }))).status).toBe(409);
  });
});

test.describe("Larkmoor", () => {
  test("policy gives the sample the same answers it has always had", () => {
    const db = demoDb();
    const all = readAll(db);
    const status = (id: string) => all.find((r) => r.id === id)!.status;
    expect(status("r-1039")).toBe("waiting");
    expect(status("r-1040")).toBe("waiting");
    expect(status("r-1041")).toBe("needs_fix");
    expect(status("r-1042")).toBe("needs_fix");
    expect(status("r-1038")).toBe("stamped");
    expect(status("rb-201")).toBe("needs_fix");
    // A rebuilt receipt shows today's tier from policy, and keeps what was missing when the pilot ran beside it.
    const rebuilt = all.find((r) => r.id === "rb-201")!;
    expect(tierOf(rebuilt)).toMatchObject({ level: "medium", set_by: "policy", policy: "standard" });
    expect(rebuilt.rebuilt?.tier_when_it_ran).toEqual({ missing: true, reason: "Nobody set a tier when the pilot started." });
    expect(tierOf(all.find((r) => r.id === "r-1042")!).level).toBe("medium");
  });

  test("Priya can sign what's waiting, and it seals and checks", () => {
    const db = demoDb();
    const stamped = stampReceipt(db, "r-1039", { approver: "Priya Raman", next: { action: "Share it", owner: "Tomás Herrera", by: "2026-11-10" } });
    expect(stamped.stamp?.mark).toBe("P. Raman");
    expect(stamped.approved_by).toMatchObject({ at: "2026-11-06T15:42:00-05:00" });
    expect(recheckReceipt(db, "r-1039")).toEqual({ ok: true, changed: [] });
  });
});
