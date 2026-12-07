import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { checkProof } from "../../scripts/proof-checker.mjs";
import { closeAll, deskDb } from "../../src/engine/datasets";
import { addAfterSigning, createReceipt, readReceipt, stampReceipt, withdrawReceipt } from "../../src/engine/desk";
import { getSalts, savePerson } from "../../src/engine/records";
import { proofOf, verify } from "../../src/engine/verify";
import { chainPinProblem } from "../../src/lib/sealing.mjs";
import { verifyPath } from "../../src/lib/verify-link";
import type { Receipt } from "../../src/lib/types";

// The chain of things added after signing can't notice its last record going missing on its own: a withdrawal
// dropped from the end would read Yes again. A link copied from the desk now pins the chain as it was then, by
// count (n) and the hash of the last record (head), and both checkers say No when the stored chain falls short.
let folder = 0;
let scratch = "";
test.beforeEach(() => {
  closeAll();
  folder += 1;
  scratch = join("test-results", `chain-pin-${process.pid}-${folder}`);
  process.env.INKFAST_DATA_DIR = scratch;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
test.afterEach(() => {
  closeAll();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** A signed receipt with an update added, then withdrawn: two records on its chain. */
function withdrawnWithChain() {
  const db = deskDb();
  savePerson(db, { name: "Sam Cole", role: "Finance Director", can_sign: true });
  const made = createReceipt(db, { title: "Q4 forecast", kind: "internal_briefing", made_by: { name: "Sam Cole" }, made_with: [{ tool: "Claude" }], sources: [{ title: "Ledger", checked: true, checked_by: "Sam Cole" }], checks: [], cost: { total_usd: 2, private: false } });
  stampReceipt(db, made.id, { approver: "Sam Cole", next: { finished: true } });
  addAfterSigning(db, made.id, { field: "update", value: { text: "Used in the board pack.", private: false }, by: "Sam Cole" });
  withdrawReceipt(db, made.id, { reason: "The numbers were wrong.", by: "Sam Cole" });
  const receipt = readReceipt(db, made.id)!;
  return { db, receipt };
}

/** What someone with the desk's file could do: take the guard off and drop the chain's last record. */
function dropLastRecord(db: ReturnType<typeof deskDb>, id: string) {
  db.exec("DROP TRIGGER addenda_never_go");
  db.prepare("DELETE FROM addenda WHERE receipt_id = ? AND position = (SELECT MAX(position) FROM addenda WHERE receipt_id = ?)").run(id, id);
}

const pinOf = (receipt: Receipt) => new URLSearchParams(verifyPath(receipt).split("?")[1]);

test("a copied link pins the fingerprint, the number of records added since, and the hash of the last", () => {
  const { receipt } = withdrawnWithChain();
  const addenda = receipt.addenda!;
  expect(addenda).toHaveLength(2);
  expect(verifyPath(receipt)).toBe(`/verify/${receipt.id}?fp=${receipt.stamp!.digest}&n=2&head=${addenda[1].hash}`);
  // Nothing added yet: the fingerprint is the whole pin, as before.
  expect(verifyPath({ ...receipt, addenda: [] })).toBe(`/verify/${receipt.id}?fp=${receipt.stamp!.digest}`);
  expect(verifyPath({ ...receipt, stamp: undefined, addenda: [] } as unknown as Receipt)).toBe(`/verify/${receipt.id}`);
});

test("the pin holds when the chain is as long or longer, and fails when it's shorter or its record is different", () => {
  const chain = [{ hash: "a".repeat(64) }, { hash: "b".repeat(64) }];
  expect(chainPinProblem(chain, {})).toBe(null);
  expect(chainPinProblem(chain, { n: "2", head: "b".repeat(64) })).toBe(null);
  expect(chainPinProblem(chain, { n: "1", head: "A".repeat(64) })).toBe(null);
  expect(chainPinProblem(chain.slice(0, 1), { n: "2", head: "b".repeat(64) })).toBe("shorter");
  expect(chainPinProblem(chain, { n: "2", head: "c".repeat(64) })).toBe("different");
  for (const pin of [{ n: "2" }, { head: "b".repeat(64) }, { n: "0", head: "b".repeat(64) }, { n: "two", head: "b".repeat(64) }, { n: "2", head: "xyz" }]) expect(chainPinProblem(chain, pin), JSON.stringify(pin)).toBe("malformed");
});

test("the server: dropping the withdrawal reads Yes on an old link, and No on a link that pins the chain", () => {
  const { db, receipt } = withdrawnWithChain();
  const pin = pinOf(receipt);
  const fp = pin.get("fp")!;
  const chain = { n: pin.get("n")!, head: pin.get("head")! };
  expect((verify(receipt.id, fp, chain) as { result: { state: string } }).result.state).toBe("withdrawn");

  dropLastRecord(db, receipt.id);
  // The known limit, still true for a link that carries only the fingerprint.
  expect((verify(receipt.id, fp) as { result: { state: string } }).result.state).toBe("ok");
  // A link that pins the chain catches it.
  const caught = (verify(receipt.id, fp, chain) as { result: { state: string; changes?: { name: string }[] } }).result;
  expect(caught.state).toBe("changed");
  expect(caught.changes?.map((change) => change.name)).toEqual(["something added after it was signed, which is now missing"]);
  // A pin that's made up or cut short is never a pass.
  expect((verify(receipt.id, fp, { n: "1" }) as { result: { state: string } }).result.state).toBe("wrong");
});

test("the outside checker: the same drop passes on the fingerprint alone, and fails with the chain pinned", () => {
  const { db, receipt } = withdrawnWithChain();
  const pin = pinOf(receipt);
  const fp = pin.get("fp")!;
  const chain = { n: pin.get("n")!, head: pin.get("head")! };
  const proofNow = () => proofOf(readReceipt(db, receipt.id)!, getSalts(db, receipt.id));
  expect(checkProof(proofNow(), fp, chain)).toEqual([]);

  dropLastRecord(db, receipt.id);
  const proof = proofNow();
  expect(checkProof(proof, fp)).toEqual([]);
  expect(checkProof(proof, fp, chain)).toEqual(["Your link says 2 things were added after signing, and only 1 is here now. Something added after it was signed is missing."]);
  expect(checkProof(proof, fp, { n: "1", head: chain.head })).toEqual(["The thing added after signing that your link names isn't the one here now."]);
  // An older link, made before anything was added, still checks as it always did.
  expect(checkProof(proof, fp, {})).toEqual([]);
});
