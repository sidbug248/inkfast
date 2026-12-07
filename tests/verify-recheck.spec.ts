import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { checkProof } from "../scripts/proof-checker.mjs";
import { addAfterSigning, withdrawReceipt } from "../src/engine/desk";
import { seal } from "../src/lib/sealing.mjs";
import { expect, open, test } from "./helpers";

const DEMO = "desk-data-test/demo.db";
const ID = "r-1038";

type Doc = Record<string, any>;

/** What an attacker with the file would do: take the guard off, and change what's stored. */
function tamper(change: (doc: Doc) => void, id = ID) {
  const db = new DatabaseSync(DEMO);
  db.exec("DROP TRIGGER IF EXISTS stamped_never_changes");
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = ?").get(id) as { doc: string }).doc) as Doc;
  change(doc);
  db.prepare("UPDATE receipts SET doc = ? WHERE id = ?").run(JSON.stringify(doc), id);
  db.close();
}

const digestOf = (id = ID) => {
  const db = new DatabaseSync(DEMO, { readOnly: true });
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = ?").get(id) as { doc: string }).doc) as Doc;
  db.close();
  return doc.stamp.digest as string;
};

const verdict = (page: Page) => page.getByRole("heading", { level: 1 });
const facts = (page: Page) => page.locator(".verify-facts");

test.describe("a signed receipt that checks out", () => {
  test("a pinned link says nothing has changed, counting the private details", async ({ page }) => {
    await open(page, `/verify/${ID}?fp=${digestOf()}`);
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    await expect(facts(page)).toContainText("Rechecked just now. Nothing has changed since it was signed, including the 6 private details hidden here.");
    await expect(facts(page)).toContainText("Inkfast records the name chosen at the desk. It can't yet prove who was at the keyboard.");
    await expect(page.getByTestId("seal")).toBeVisible();
    await expect(page.getByTestId("hold")).toBeVisible();
    await expect(page.getByText("isn't built yet")).toHaveCount(0);
  });

  test("a bare link still works, and says less", async ({ page }) => {
    await open(page, `/verify/${ID}`);
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    await expect(facts(page)).toContainText("What's stored matches its stamp");
    await expect(facts(page)).toContainText("can't tell if the whole receipt was rewritten");
    await expect(facts(page)).not.toContainText("Nothing has changed");
  });

  test("Check it yourself opens the proof", async ({ page }) => {
    await open(page, `/verify/${ID}`);
    const link = page.getByRole("link", { name: "Check it yourself" });
    await expect(link).toHaveAttribute("href", `/verify/${ID}/proof.json`);
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/proof\.json$/);
  });

  test("the copied link from the desk carries the fingerprint", async ({ page }) => {
    await open(page, `/receipts/${ID}`);
    await expect(page.getByRole("link", { name: "Open the verify page" })).toHaveAttribute("href", `/verify/${ID}?fp=${digestOf()}`);
  });
});

test.describe("unsigned and withdrawn", () => {
  test("an unsigned receipt keeps its answer", async ({ page }) => {
    await open(page, "/verify/r-1039");
    await expect(verdict(page)).toHaveText("Not yet. Nobody has signed it.");
    await expect(page.getByRole("link", { name: "Check it yourself" })).toHaveCount(0);
  });

  test("a withdrawn receipt says who, why, and that nobody signed it", async ({ page }) => {
    const db = new DatabaseSync(DEMO);
    withdrawReceipt(db, "r-1039", { reason: "Filed under the wrong kind of work.", by: "Dele Adeyemi" });
    db.close();
    await open(page, "/verify/r-1039");
    await expect(verdict(page)).toHaveText("No. This work was withdrawn.");
    await expect(facts(page)).toContainText("Dele Adeyemi withdrew it on");
    await expect(facts(page)).toContainText("Their reason: Filed under the wrong kind of work.");
    await expect(page.locator('[data-field="stamp"]')).toContainText("Nobody signed this receipt.");
    await expect(page.locator('[data-field="approved_by"]')).toContainText("Not signed");
    await expect(page.getByTestId("seal")).toHaveCount(0);
  });

  test("a pinned link to something unsigned is not what was sent", async ({ page }) => {
    await open(page, `/verify/r-1039?fp=${"a".repeat(64)}`);
    await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");
  });
});

test.describe("a link that doesn't match", () => {
  for (const [name, fp] of [
    ["another fingerprint", "ab".repeat(32)],
    ["a short one", "abc"],
    ["an empty one", ""],
    ["markup", "<script>alert(1)</script>"],
  ] as const) {
    test(`${name} is a no, and shows what the link held`, async ({ page }) => {
      await open(page, `/verify/${ID}?fp=${encodeURIComponent(fp)}`);
      await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");
      await expect(page.locator('[data-field="stamp"]')).toContainText("Not the fingerprint in your link");
      await expect(page.getByTestId("seal")).toHaveCount(0);
      await expect(page.getByTestId("hold")).toHaveCount(0);
      await expect(page.getByTestId("watermark")).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { alerted?: boolean }).alerted)).toBeUndefined();
    });
  }
});

// Each one changes something that was signed, with the guard taken off.
const TAMPERS: { name: string; expect: string; fieldShows?: string; secret?: string; hiddenField?: boolean; change: (doc: Doc) => void }[] = [
  { name: "a private cost", expect: "A private detail changed: the cost.", fieldShows: "cost", secret: "999999.99", change: (d) => (d.cost.total_usd = 999999.99) },
  { name: "a private outcome", expect: "A private detail changed: the outcome.", fieldShows: "outcome", secret: "SECRET-OUTCOME-VALUE", change: (d) => (d.outcome.summary = "SECRET-OUTCOME-VALUE") },
  { name: "a private source", expect: "A private detail changed: a source.", fieldShows: "sources", secret: "SECRET-SOURCE-VALUE", change: (d) => (d.sources.find((s: Doc) => s.private).title = "SECRET-SOURCE-VALUE") },
  { name: "the title", expect: "This changed: what was made.", change: (d) => (d.work.title = "Something else") },
  { name: "who signed", expect: "This changed: who signed it.", fieldShows: "approved_by", change: (d) => (d.approved_by.name = "Someone Else") },
  { name: "the tier", expect: "This changed: the risk tier.", fieldShows: "risk_tier", change: (d) => (d.risk_tier.level = "low") },
  { name: "a check", expect: "This changed: the checks.", fieldShows: "checks", change: (d) => (d.checks[0].result = "passed") && (d.checks[0].name = "Rewritten") },
  { name: "the tools", expect: "This changed: the tools used.", fieldShows: "made_with", change: (d) => (d.made_with[0].used_for = "Rewritten") },
  { name: "what's next", expect: "This changed: what happens next.", fieldShows: "next", change: (d) => (d.next.owner = "Someone Else") },
  { name: "the stamp's own time", expect: "This changed: the stamp.", change: (d) => (d.stamp.stamped_at = "2020-01-01T00:00:00Z") },
  { name: "the fingerprint itself", expect: "This changed: the stamp.", change: (d) => (d.stamp.digest = "0".repeat(64)) },
  { name: "a field's recorded hash", expect: "A private detail changed: the cost.", change: (d) => (d.stamp.fields.cost = "0".repeat(64)) },
  { name: "a private flag turned off", expect: "This changed: what was kept private", change: (d) => (d.outcome.private = false) },
  { name: "a signed field removed", expect: "the tools used", change: (d) => { delete d.stamp.fields.made_with; d.made_with = []; } },
];

test.describe("a receipt changed after signing", () => {
  for (const item of TAMPERS) {
    test(`${item.name}: says no, names the part, and leaks no value`, async ({ page, request }) => {
      const pinned = digestOf();
      tamper(item.change);
      // Whatever the link, a failed recheck is what it says first.
      for (const path of [`/verify/${ID}`, `/verify/${ID}?fp=${pinned}`]) {
        await open(page, path);
        await expect(verdict(page)).toHaveText("No. This receipt changed after it was signed.");
        await expect(facts(page)).toContainText(item.expect);
        await expect(page.getByTestId("seal")).toHaveCount(0);
        await expect(page.getByTestId("hold")).toHaveCount(0);
        await expect(page.locator('[data-field="stamp"]')).toContainText("Does not match");
      }
      if (item.fieldShows) await expect(page.locator(`[data-field="${item.fieldShows}"]`).getByTestId("changed-note")).toBeVisible();

      const proof = await (await request.get(`/verify/${ID}/proof.json`)).json();
      expect(proof.rechecked.ok).toBe(false);
      // Only the company's server holds a hidden field's salt, so an outsider's check covers what's shown.
      if (!item.secret && !item.hiddenField) expect(checkProof(proof).length).toBeGreaterThan(0);

      if (item.secret) {
        const bodies = [await (await request.get(`/verify/${ID}`)).text(), JSON.stringify(proof), await (await request.get(`/verify/${ID}/opengraph-image`)).text()];
        for (const body of bodies) expect(body).not.toContain(item.secret);
      }
    });
  }

  test("a changed salt fails too", async ({ page }) => {
    const db = new DatabaseSync(DEMO);
    db.exec("DROP TRIGGER IF EXISTS salts_never_change");
    db.prepare("UPDATE stamp_salts SET salt = 'x' WHERE receipt_id = ? AND path = 'work'").run(ID);
    db.close();
    await open(page, `/verify/${ID}`);
    await expect(verdict(page)).toHaveText("No. This receipt changed after it was signed.");
    await expect(facts(page)).toContainText("what was made");
  });

  test("a preview image stops showing a seal once a receipt has failed", async ({ request }) => {
    const before = await (await request.get(`/verify/${ID}/opengraph-image`)).body();
    tamper((d) => (d.work.title = "Something else"));
    const page = await (await request.get(`/verify/${ID}`)).text();
    expect(page).toContain("No. This receipt changed after it was signed.");
    const after = await (await request.get(`/verify/${ID}/opengraph-image`)).body();
    expect(after.equals(before)).toBe(false);
  });

  test("something unreadable can't be checked, and that's a no", async ({ page, request }) => {
    const db = new DatabaseSync(DEMO);
    db.exec("DROP TRIGGER IF EXISTS stamped_never_changes");
    db.exec("PRAGMA ignore_check_constraints = ON");
    db.prepare("UPDATE receipts SET doc = '{\"not\":\"a receipt\"}' WHERE id = ?").run(ID);
    db.close();
    await open(page, `/verify/${ID}`);
    await expect(verdict(page)).toHaveText("No. This receipt can't be checked right now.");
    await expect(page.getByTestId("seal")).toHaveCount(0);
    expect((await request.get(`/verify/${ID}/proof.json`)).status()).not.toBe(200);
  });
});

test("rewriting everything and re-sealing passes a bare link and fails a pinned one, which is the limit we state", async ({ page, request }) => {
  const pinned = digestOf();
  const db = new DatabaseSync(DEMO);
  db.exec("DROP TRIGGER IF EXISTS stamped_never_changes; DROP TRIGGER IF EXISTS salts_never_change; DROP TRIGGER IF EXISTS salts_never_go");
  const doc = JSON.parse((db.prepare("SELECT doc FROM receipts WHERE id = ?").get(ID) as { doc: string }).doc) as Doc;
  doc.cost.total_usd = 1;
  const { stamp, salts } = seal(doc, () => "fresh");
  doc.stamp = stamp;
  db.prepare("UPDATE receipts SET doc = ? WHERE id = ?").run(JSON.stringify(doc), ID);
  db.prepare("DELETE FROM stamp_salts WHERE receipt_id = ?").run(ID);
  for (const [path, salt] of Object.entries(salts)) db.prepare("INSERT INTO stamp_salts (receipt_id, path, salt) VALUES (?, ?, ?)").run(ID, path, salt);
  db.close();

  await open(page, `/verify/${ID}`);
  await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
  await expect(facts(page)).toContainText("can't tell if the whole receipt was rewritten");

  await open(page, `/verify/${ID}?fp=${pinned}`);
  await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");

  const proof = await (await request.get(`/verify/${ID}/proof.json`)).json();
  expect(checkProof(proof)).toEqual([]);
  expect(checkProof(proof, pinned)).toEqual(["This isn't the fingerprint in your link."]);
});

test.describe("the proof", () => {
  test("a checker that imports nothing from Inkfast recomputes every signed receipt's fingerprint", async ({ request }) => {
    const source = readFileSync("scripts/proof-checker.mjs", "utf8");
    expect(source.match(/from "[^"]+"/g)).toEqual(['from "node:crypto"']);
    const ids = (JSON.parse(readFileSync("data/receipts.json", "utf8")) as Doc[]).filter((r) => r.status === "stamped").map((r) => r.id as string);
    expect(ids.length).toBe(8);
    for (const id of ids) {
      const proof = await (await request.get(`/verify/${id}/proof.json`)).json();
      expect(proof.rechecked).toEqual({ ok: true, changed: [] });
      expect(checkProof(proof), id).toEqual([]);
      expect(checkProof(proof, proof.fingerprint), id).toEqual([]);
    }
  });

  test("it holds no private value and no hidden salt", async ({ request }) => {
    const doc = (JSON.parse(readFileSync("data/receipts.json", "utf8")) as Doc[]).find((r) => r.id === ID)!;
    const proof = await (await request.get(`/verify/${ID}/proof.json`)).json();
    // Two private sources, the cost, the outcome and two pieces of private evidence.
    expect(proof.hidden.length).toBe(6);
    const text = JSON.stringify(proof);
    for (const source of doc.sources.filter((s: Doc) => s.private)) expect(text).not.toContain(source.title);
    for (const piece of doc.checks.flatMap((c: Doc) => c.evidence ?? []).filter((e: Doc) => e.private)) {
      expect(text).not.toContain(piece.name);
      expect(text).not.toContain(piece.url);
    }
    expect(text).not.toContain(`"total_usd":${doc.cost.total_usd}`);
    expect(text).not.toContain(doc.outcome.summary);
    for (const path of proof.hidden) {
      expect(proof.shown[path]).toBeUndefined();
      expect(proof.field_hashes[path]).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test("an unsigned receipt has nothing to prove, and an unknown one isn't there", async ({ request }) => {
    expect(await (await request.get("/verify/r-1039/proof.json")).json()).toMatchObject({ signed: false });
    expect((await request.get("/verify/nothing/proof.json")).status()).toBe(404);
    expect((await request.get("/verify/rb-203/proof.json")).status()).toBe(404);
  });

  test("something added after signing chains on, and the recheck still passes", async ({ page, request }) => {
    const db = new DatabaseSync(DEMO);
    addAfterSigning(db, ID, { field: "update", value: { text: "Alder Street signed for two years.", private: false }, by: "Ben Aldous" });
    addAfterSigning(db, ID, { field: "update", value: { text: "Renewal worth 9.5 percent more.", private: true }, by: "Ben Aldous" });
    db.close();
    await open(page, `/verify/${ID}?fp=${digestOf()}`);
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    await expect(facts(page)).toContainText("including the 7 private details");
    await expect(page.locator('[data-field="outcome"]')).toContainText("Alder Street signed for two years.");
    await expect(page.locator('[data-field="outcome"]')).toContainText("Added later by Ben Aldous,");
    const proof = await (await request.get(`/verify/${ID}/proof.json`)).json();
    expect(checkProof(proof)).toEqual([]);
    expect(JSON.stringify(proof)).not.toContain("9.5");
    expect(await (await request.get(`/verify/${ID}`)).text()).not.toContain("9.5 percent");

    // And changing it afterwards breaks the chain.
    const later = new DatabaseSync(DEMO);
    later.exec("DROP TRIGGER IF EXISTS addenda_never_change");
    const stored = JSON.parse((later.prepare("SELECT doc FROM addenda WHERE receipt_id = ? AND position = 0").get(ID) as { doc: string }).doc);
    stored.value.text = "Rewritten.";
    later.prepare("UPDATE addenda SET doc = ? WHERE receipt_id = ? AND position = 0").run(JSON.stringify(stored), ID);
    later.close();
    await open(page, `/verify/${ID}`);
    await expect(verdict(page)).toHaveText("No. This receipt changed after it was signed.");
    await expect(facts(page)).toContainText("something added later");
  });
});

test.describe("any browser", () => {
  test("with JavaScript off, the whole answer is in the page", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`/verify/${ID}?fp=${digestOf()}`);
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    await expect(facts(page)).toContainText("Rechecked just now.");
    await expect(page.getByTestId("receipt")).toBeVisible();
    await page.goto(`/verify/${ID}?fp=${"ab".repeat(32)}`);
    await expect(verdict(page)).toHaveText("No. This isn't the receipt you were sent.");
    await page.goto("/verify/r-1039");
    await expect(verdict(page)).toHaveText("Not yet. Nobody has signed it.");
    await context.close();
  });

  test("a browser with nothing stored gets the same answer", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`/verify/${ID}`, { waitUntil: "networkidle" });
    await expect(verdict(page)).toHaveText("Yes. A named person signed it.");
    expect(await page.evaluate(() => localStorage.getItem("receipts-state"))).toBeNull();
    await context.close();
  });
});

test.describe("plain language", () => {
  test("every state says it plainly", async ({ page }) => {
    await open(page, `/verify/${ID}`);
    await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
    await expect(facts(page)).toContainText("We checked it just now. It still matches its stamp.");

    await open(page, `/verify/${ID}?fp=${"ab".repeat(32)}`);
    await expect(verdict(page)).toHaveText("No. This is not the receipt you were sent.");

    tamper((d) => (d.cost.total_usd = 1));
    await open(page, `/verify/${ID}`);
    await expect(verdict(page)).toHaveText("No. Someone changed this after it was signed.");
    await expect(facts(page)).toContainText("A private part changed: the cost.");
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`axe, ${colorScheme}`, () => {
    test.use({ colorScheme });
    const scan = async (page: Page) => {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    };
    test("ok, changed, wrong and withdrawn all pass", async ({ page }) => {
      await open(page, `/verify/${ID}?fp=${digestOf()}`);
      await scan(page);
      await open(page, `/verify/${ID}?fp=${"ab".repeat(32)}`);
      await scan(page);
      tamper((d) => (d.cost.total_usd = 1));
      await open(page, `/verify/${ID}`);
      await scan(page);
      const db = new DatabaseSync(DEMO);
      withdrawReceipt(db, "r-1039", { reason: "Filed wrong.", by: "Dele Adeyemi" });
      db.close();
      await open(page, "/verify/r-1039");
      await scan(page);
    });
    test("a failed verify fits a 320px screen", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 700 });
      tamper((d) => (d.cost.total_usd = 1));
      await open(page, `/verify/${ID}`);
      await scan(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  });
}

test("failure is ink, never the stamp's color", async ({ page }) => {
  tamper((d) => (d.cost.total_usd = 1));
  await open(page, `/verify/${ID}`);
  const colors = await page.locator(".broken-seal").evaluate((el) => {
    const probe = document.createElement("div");
    probe.style.color = "var(--ink)";
    document.body.append(probe);
    const ink = getComputedStyle(probe).color;
    probe.style.color = "var(--stamp)";
    const stamp = getComputedStyle(probe).color;
    probe.remove();
    return { mine: getComputedStyle(el).color, ink, stamp };
  });
  expect(colors.mine).toBe(colors.ink);
  expect(colors.mine).not.toBe(colors.stamp);
});

test.describe("the line under the verdict", () => {
  const YES = /shared this receipt with you|sent you this receipt/;
  const note = (page: Page) => page.locator(".verify-note");
  const plainOn = async (page: Page) => {
    await page.getByRole("switch", { name: /Plain language/ }).check({ force: true });
    await expect(page.getByRole("switch", { name: /Plain language/ })).toBeChecked();
  };

  test("a yes says who shared it, in both voices", async ({ page }) => {
    await open(page, `/verify/${ID}?fp=${digestOf()}`);
    await expect(note(page)).toHaveText("Larkmoor Provisions shared this receipt with you. You don't need an account to check it.");
    await plainOn(page);
    await expect(note(page)).toHaveText("Larkmoor Provisions sent you this receipt. You do not need an account to read it.");
  });

  const notYes: [string, string, () => void][] = [
    ["not yet", "/verify/r-1039", () => undefined],
    ["the wrong fingerprint", `/verify/${ID}?fp=${"ab".repeat(32)}`, () => undefined],
    ["changed after signing", `/verify/${ID}`, () => tamper((doc) => { doc.cost.total_usd = 1; })],
    [
      "withdrawn before signing",
      "/verify/r-1039",
      () => {
        const db = new DatabaseSync(DEMO);
        withdrawReceipt(db, "r-1039", { reason: "Filed under the wrong kind of work.", by: "Dele Adeyemi" });
        db.close();
      },
    ],
  ];
  for (const [name, path, arrange] of notYes) {
    test(`${name} never claims anyone sent it, in either voice`, async ({ page }) => {
      arrange();
      await open(page, path);
      await expect(note(page)).toHaveText("You don't need an account to check this.");
      await expect(page.locator("main")).not.toContainText(YES);
      await plainOn(page);
      await expect(note(page)).toHaveText("You do not need an account to read this.");
      await expect(page.locator("main")).not.toContainText(YES);
    });
  }
});
