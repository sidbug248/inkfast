import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReceiptScreen } from "@/components/ReceiptScreen";
import { receiptHistory } from "@/engine/history";
import { shareBase, verifyBase } from "@/engine/share";
import { plainLabels, receiptFacts } from "@/engine/view";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: receiptFacts(id)?.receipt.work.title ?? "Receipt" };
}

export default async function ReceiptPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { saved } = await searchParams;
  const facts = receiptFacts(id);
  if (!facts) notFound();
  return (
    <ReceiptScreen
      receipt={facts.receipt}
      companyName={facts.company.name}
      preset={facts.preset}
      people={facts.people}
      viewer={facts.viewer}
      suggestion={facts.suggestion}
      waiting={facts.waiting}
      plain={facts.plain}
      justSaved={saved === "1"}
      shareUrl={facts.shareUrl}
      alerts={facts.alerts}
      plainLabels={plainLabels()}
      rescue={facts.rescue}
      replacedBy={facts.replacedBy}
      history={receiptHistory(facts.db, id, facts.company.time_zone)}
      sample={facts.sample}
      verifyBase={verifyBase()}
      shared={!!shareBase()}
      today={facts.today}
    />
  );
}
