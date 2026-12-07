import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ReceiptForm } from "@/components/ReceiptForm";
import { readReceipt } from "@/engine/desk";
import { deskContext } from "@/engine/view";
import { pickableKinds as kinds } from "@/lib/policies";
import { isGap } from "@/lib/types";

export const metadata: Metadata = { title: "New receipt" };

type Props = { searchParams: Promise<{ decide?: string | string[]; replaces?: string | string[] }> };

export default async function NewReceiptPage({ searchParams }: Props) {
  const { db, company, preset, people } = deskContext();
  // A receipt needs someone to make it and someone to sign it, so that comes first.
  if (people.length === 0) redirect("/setup?first=1");
  const { decide, replaces } = await searchParams;
  // A replacement for withdrawn work starts from the old receipt's words. The old receipt is only read.
  const old = typeof replaces === "string" ? readReceipt(db, replaces) : undefined;
  const replacing = old && old.provenance === "live" && (old.status === "withdrawn" || old.withdrawn) ? old : undefined;
  // A go or no-go has its own short form, and so does the replacement for one that was withdrawn.
  const decided = replacing?.work.decides ?? (typeof decide === "string" ? decide : undefined);
  // A go or no-go lives under its rescue, so the menu says Pilot rescue. The old address still leads there.
  if (decided) redirect(`/rescue/${encodeURIComponent(decided)}/decide${replacing?.work.decides ? `?replaces=${encodeURIComponent(replacing.id)}` : ""}`);
  const prefill = undefined;
  // What the old receipt produced comes along too, so a replaced decision is still a decision. It can be changed before saving.
  const produced = replacing && replacing.outcome && !isGap(replacing.outcome) ? replacing.outcome : undefined;
  const start = replacing
    ? {
        title: replacing.work.title,
        summary: replacing.work.summary,
        kind: replacing.work.kind,
        team: replacing.work.team,
        replaces: { id: replacing.id, title: replacing.work.title },
        ...(produced?.type ? { outcomeType: produced.type } : {}),
        ...(produced?.summary ? { outcomeText: produced.summary } : {}),
        ...(produced ? { outcomePrivate: produced.private } : {}),
        // A replaced decision is asked for as a decision, the way the first one was.
        ...(produced?.type === "decision" ? { question: "What is being decided?", outcomeLabel: "The decision, and why" } : {}),
      }
    : prefill;
  return <ReceiptForm preset={preset} kinds={kinds} people={people} companyName={company.name} prefill={start} />;
}
