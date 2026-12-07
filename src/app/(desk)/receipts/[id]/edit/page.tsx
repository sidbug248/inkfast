import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ReceiptForm } from "@/components/ReceiptForm";
import { receiptFacts } from "@/engine/view";
import { pickableKinds as kinds } from "@/lib/policies";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Change this receipt" };

export default async function EditReceiptPage({ params }: Props) {
  const { id } = await params;
  const facts = receiptFacts(id);
  if (!facts) notFound();
  const { receipt } = facts;
  if (receipt.provenance !== "live" || (receipt.status !== "waiting" && receipt.status !== "needs_fix" && receipt.status !== "recorded")) redirect(`/receipts/${id}`);
  return <ReceiptForm preset={facts.preset} kinds={kinds} people={facts.people} companyName={facts.company.name} existing={{ receipt, version: facts.version }} />;
}
