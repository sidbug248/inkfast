import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { closeAll, demoDb, deskDb } from "../../src/engine/datasets";
import { readAll, readReceipt } from "../../src/engine/desk";
import { savePerson, setSetting } from "../../src/engine/records";
import { bringInPilot } from "../../src/engine/rescue";
import { templateCsv } from "../../src/lib/rescue-import";
import { pilotBody } from "../support/pilot";

// Rebuilt receipts, read back, follow the published format, and the template in docs is the one the app saves.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `rescue-format-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const validator = () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  (addFormats as unknown as { default: (a: Ajv2020) => void }).default?.(ajv) ?? (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  return ajv.compile(JSON.parse(readFileSync("spec/receipt-v0.1.json", "utf8")));
};

test("every rebuilt receipt, from a real pilot and from Larkmoor, matches the spec as it's read", () => {
  const validate = validator();
  const db = deskDb();
  savePerson(db, { name: "Dana Okafor", role: "Controller", can_sign: true });
  setSetting(db, "clock", "2026-11-11T15:00:00.000Z");
  const record = bringInPilot(db, "desk", pilotBody({ answers: { kinds: { "AP coding": "internal_analysis" } } }) as never);
  const rebuilt = [...record.receipts.map((id) => readReceipt(db, id)!), ...readAll(demoDb()).filter((r) => r.provenance === "rebuilt")];
  expect(rebuilt).toHaveLength(10);
  for (const receipt of rebuilt) expect(validate(receipt), `${receipt.id}: ${JSON.stringify(validate.errors)}`).toBe(true);
  // And the format refuses a claim dressed up as a field of its own.
  const [one] = rebuilt;
  expect(validate({ ...one, rebuilt: { ...one.rebuilt, claims: { ...one.rebuilt!.claims, stamp: "yes" } } })).toBe(false);
});

test("the template in docs is the one the app saves", () => {
  expect(readFileSync(join("docs", "pilot-log-template.csv"), "utf8")).toBe(templateCsv());
});
