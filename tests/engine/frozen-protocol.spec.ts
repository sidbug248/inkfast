// The protocol's names are frozen. They carry the project's original name, and every seal, proof and backup ever
// made depends on them, so a rename of the product must never touch them. If one of these tests fails, a tag was
// changed: put it back. Changing one breaks every existing seal and every restore of an existing desk.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { addendumHash, leafHash, rootOf, SCHEME } from "../../src/lib/sealing.mjs";
import { APPLICATION_ID } from "../../src/engine/schema.mjs";
import { checkProof } from "../../scripts/proof-checker.mjs";

const LEAF = "receipts/leaf/v1";
const ROOT = "receipts/root/v1";
const ADDENDUM = "receipts/addendum/v1";
const read = (path: string) => readFileSync(path, "utf8");

test("the seal's hashes are made with the frozen tags, to the bit", () => {
  // Fixed vectors, worked out once by hand from the spec. A changed tag changes every one of them.
  expect(leafHash("work", "salt-a", { title: "x" })).toBe("da114c8824ba5993dc5977f212abbc64a5c66bbc0754824fdc7d3aab59ab8474");
  expect(rootOf({ b: "2", a: "1" })).toBe("8662ba0107a4a3122a2d0f4e7e330061b079c736a0e6bdd8e713cd9f6d01df13");
  expect(addendumHash("prev", "salt-b", { field: "outcome", value: "ok", by: "Ana", at: "2026-01-01T00:00:00Z" })).toBe(
    "7b0cadda57ba46f1f6667842474713e451ebba50e93ac505491fde65cf92de8d",
  );
});

test("the scheme name, the database's application id and the browser's storage key are frozen", () => {
  expect(SCHEME).toBe("salted-fields-v1");
  // "RCPT". A restore refuses any file without it, so changing it would lock out every existing desk and backup.
  expect(APPLICATION_ID).toBe(0x52435054);
  expect(read("src/lib/demo-store.ts")).toContain('const KEY = "receipts-demo-v1";');
});

test("the names kept from before the rename stay as they are", () => {
  // Saved in people's browsers: a changed key would forget their theme and print every receipt again.
  expect(read("src/components/ThemeToggle.tsx")).toContain('const KEY = "receipts-theme";');
  expect(read("src/app/layout.tsx")).toContain('localStorage.getItem("receipts-theme")');
  expect(read("src/lib/print-once.ts")).toContain('export const PRINTED_KEY = "receipts-printed-v1";');
  // Written into every stamped PDF, and read back by "Check a file". PDFs stamped before must still match.
  const stamp = read("src/engine/stamp-pdf.ts");
  for (const key of ["ReceiptsId", "ReceiptsFingerprint", "ReceiptsVerify"]) expect(stamp).toContain(`PDFName.of("${key}")`);
  const check = read("src/components/CheckFile.tsx");
  for (const key of ["ReceiptsId", "ReceiptsFingerprint"]) expect(check).toContain(`/${key} `);
  // The desk's own note that a source changed is sealed under this name, so a new name would break the chain.
  expect(read("src/engine/desk.ts")).toContain('chainOn(db, row, "source_changed", value, "Receipts")');
});

test("settings and connections from before the rename still work", () => {
  // Each setting is INKFAST_<name>, and the old RECEIPTS_<name> is still read. The new name wins if both are set.
  expect(read("src/lib/env.mjs")).toContain("env[`INKFAST_${name}`] ?? env[`RECEIPTS_${name}`]");
  expect(read("src/app/api/agent/[tool]/route.ts")).toContain('request.headers.get("x-inkfast-agent") ?? request.headers.get("x-receipts-agent")');
  expect(read("start-receipts.cmd")).toContain('@call "%~dp0start-inkfast.cmd" %*');
});

test("the outside checker uses the same frozen tags, and agrees with the server's hashes", () => {
  const checker = read("scripts/proof-checker.mjs");
  for (const tag of [LEAF, ROOT, ADDENDUM]) expect(checker).toContain(`${tag}\\n`);
  const salt = "salt-a";
  const value = { title: "x" };
  const hash = leafHash("work", salt, value);
  const fingerprint = rootOf({ work: hash });
  expect(checkProof({ field_hashes: { work: hash }, shown: { work: { salt, value } }, hidden: [], fingerprint, addenda: [] }, fingerprint)).toEqual([]);
});

test("the verify page's how-to-check text and every spec name the frozen tags", () => {
  const how = read("src/engine/verify.ts");
  for (const tag of [LEAF, ROOT, ADDENDUM]) expect(how).toContain(tag);
  for (const path of ["spec/receipt-v0.1.json", "spec/receipt-v0.2.json", "spec/receipt-v0.3.json", "spec/receipt-v0.4.json", "spec/receipt-v0.5.json"]) {
    const spec = read(path);
    for (const tag of [LEAF, ROOT, ADDENDUM]) expect(spec).toContain(tag);
    expect(spec).toContain('"const": "salted-fields-v1"');
    expect(spec).toContain("These tags carry the project's original name and are frozen protocol identifiers.");
  }
});
