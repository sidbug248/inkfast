import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RescueReport } from "@/components/RescueReport";
import { rescueOnDesk } from "@/engine/view";

export const metadata: Metadata = { title: "Pilot rescue" };

type Props = { params: Promise<{ id: string }> };

export default async function RescueReportPage({ params }: Props) {
  const found = rescueOnDesk((await params).id);
  // A rescue that was set aside still opens. The report shows it as it was, with nothing left to press.
  if (!found) notFound();
  return <RescueReport rescue={found.rescue} receipts={found.receipts} report={found.report} people={found.people.map((p) => p.name)} approvers={found.people.filter((p) => p.can_sign).map((p) => p.name)} policy={found.preset} earlier={found.earlier} />;
}
