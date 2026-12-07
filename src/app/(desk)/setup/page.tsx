import type { Metadata } from "next";
import { Suspense } from "react";
import { SetupScreen } from "@/components/SetupScreen";
import { listAgents } from "@/engine/agents";
import { listBackups } from "@/engine/backup.mjs";
import { readAll } from "@/engine/desk";
import { shareState } from "@/engine/share";
import { deskContext, peopleWhoLeft, policyFacts } from "@/engine/view";

export const metadata: Metadata = { title: "Setup" };

export default async function SetupPage() {
  const { db, company, companySet, people, sample, now } = deskContext();
  const { activeId, open } = policyFacts();
  return (
    <Suspense>
      <SetupScreen company={company} companySet={companySet} people={people} gone={sample ? [] : peopleWhoLeft()} sample={sample} backups={sample ? [] : listBackups()} now={now} noReceipts={readAll(db).length === 0} activePolicy={activeId} openWork={open} sharing={shareState()} agents={sample ? [] : listAgents(db)} />
    </Suspense>
  );
}
