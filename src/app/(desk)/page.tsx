import type { Metadata } from "next";
import { FirstRun } from "@/components/FirstRun";
import { HomeScreen } from "@/components/HomeScreen";
import { homeFacts } from "@/engine/view";

export const metadata: Metadata = { title: "This week" };

export default function HomePage() {
  const { company, week, receipts, lapsedEarlier, nothingYet, sample, alerts, rebuilt, preset, signers } = homeFacts();
  if (nothingYet && !sample) return <FirstRun />;
  return <HomeScreen receipts={receipts} companyName={company.name} week={week} alerts={alerts} rebuilt={rebuilt} lapsedEarlier={lapsedEarlier} preset={preset} signers={signers} />;
}
