import type { Metadata } from "next";
import { CostScreen } from "@/components/CostScreen";
import { readAll } from "@/engine/desk";
import { deskContext } from "@/engine/view";
import { getSetting } from "@/engine/records";
import { kinds, isTest } from "@/lib/policies";
import { NOT_SURE } from "@/lib/policy";
import { weekOf, type Week } from "@/lib/week";

export const metadata: Metadata = { title: "Cost per outcome" };

export default function CostsPage() {
  const { db, company, now } = deskContext();
  const week = getSetting<Week>(db, "week") ?? weekOf(now, company.time_zone);
  return <CostScreen receipts={readAll(db).filter((receipt) => !isTest(receipt))} companyName={company.name} timeZone={company.time_zone} now={now} week={week} kindLabels={{ ...Object.fromEntries(kinds.map((kind) => [kind.id, kind.label])), [NOT_SURE]: "Not sure yet" }} />;
}
