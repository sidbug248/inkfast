// Loads Larkmoor Provisions, the made-up company, from the sample files in data/. These are read at run
// time and only here, so no sample receipt can end up in code sent to a browser.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { demoSalt } from "@/lib/demo-salt.mjs";
import { leavesOf, recheck } from "@/lib/sealing.mjs";
import type { Receipt } from "@/lib/types";
import { inTransaction, insertReceipt, logEvent, putSalts, savePerson, setSetting, type Stored } from "./records";

const read = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "data", name), "utf8"));

/** Who can sign as a named approver at Larkmoor. */
const LARKMOOR_SIGNERS = ["Priya Raman", "Grace Lindqvist"];

/**
 * An import never gets to set its own tier, status or signature, and the sample is no exception: open
 * receipts lose those here and policy works them out. Only what was genuinely signed keeps them.
 */
function asStored(receipt: Receipt): Stored {
  if (receipt.status === "stamped") return receipt;
  // A rebuilt receipt keeps what was missing when the pilot ran, a tier gap and a signature gap, and nothing that would count.
  if (receipt.provenance === "rebuilt") {
    const { status: _status, stamp: _stamp, ...rest } = receipt;
    return rest;
  }
  const { status: _status, risk_tier: _tier, approved_by: _approver, stamp: _stamp, ...rest } = receipt;
  return rest;
}

export function seedLarkmoor(db: DatabaseSync) {
  const company = read("company.json");
  const live: Receipt[] = read("receipts.json");
  const { receipts: rebuilt, ...rescue } = read("rescue.json") as { receipts: Receipt[] };
  const plain = read("plain-language.json");
  const policies = read("policies.json");
  const history = read("history.json") as { events: { at: string; actor?: string; type: string; receipt_id?: string; detail?: unknown }[] };

  inTransaction(db, () => {
    setSetting(db, "dataset", "demo");
    setSetting(db, "company", { name: company.name, about: company.about, time_zone: company.time_zone });
    setSetting(db, "clock", company.now);
    setSetting(db, "week", company.week);
    setSetting(db, "viewer", company.viewer);
    setSetting(db, "suggested_next", company.suggested_next);
    setSetting(db, "plain", plain.receipts);
    setSetting(db, "rescue", rescue);
    setSetting(db, "active_policy", policies.active);

    for (const person of company.people as { name: string; role: string }[]) {
      savePerson(db, { name: person.name, role: person.role, can_sign: LARKMOOR_SIGNERS.includes(person.name) });
    }

    for (const receipt of [...live, ...rebuilt]) {
      const state = receipt.status === "stamped" ? "stamped" : "open";
      insertReceipt(db, state, asStored(receipt));
      logEvent(db, { receipt_id: receipt.id, at: receipt.created_at, actor: receipt.work.made_by?.name ?? null, type: "made" });
      if (state === "stamped") {
        const salts = Object.fromEntries(Object.keys(leavesOf(receipt)).map((path) => [path, demoSalt(receipt.id, path)]));
        // A sample that doesn't check would make every verify test a lie, so it stops here instead.
        const result = recheck(receipt, salts);
        if (!result.ok) throw new Error(`Sample receipt ${receipt.id} doesn't match its seal: ${result.changed.join(", ")}. Run npm run stamp:data.`);
        putSalts(db, receipt.id, salts);
        logEvent(db, { receipt_id: receipt.id, at: receipt.stamp!.stamped_at, actor: (receipt.approved_by as { name: string }).name, type: "stamped" });
      }
    }
    // The rest of Larkmoor's made-up history, so its History screen has something to show.
    for (const event of history.events) logEvent(db, { at: event.at, actor: event.actor ?? null, type: event.type, receipt_id: event.receipt_id ?? null, ...(event.detail === undefined ? {} : { detail: event.detail }) });
  });
}
