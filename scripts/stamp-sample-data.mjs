// Seals every stamped sample receipt with the real scheme, using Larkmoor's fixed demo salts.
// Run after editing data/receipts.json: npm run stamp:data
import { readFileSync, writeFileSync } from "node:fs";
import { demoSalt } from "../src/lib/demo-salt.mjs";
import { seal } from "../src/lib/sealing.mjs";

const path = "data/receipts.json";
const receipts = JSON.parse(readFileSync(path, "utf8"));

for (const receipt of receipts) {
  if (receipt.status !== "stamped") continue;
  const short = receipt.approved_by.name.split(" ");
  receipt.stamp = { mark: `${short[0][0]}. ${short[short.length - 1]}`, stamped_at: receipt.approved_by.at };
  receipt.stamp = seal(receipt, (leaf) => demoSalt(receipt.id, leaf)).stamp;
}

writeFileSync(path, `${JSON.stringify(receipts, null, 2)}\n`);
console.log(`Stamped ${receipts.filter((r) => r.stamp).length} receipts.`);
