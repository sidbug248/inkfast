import { headers } from "next/headers";
import { DeskShell } from "@/components/DeskShell";
import { readInbox } from "@/engine/agents";
import { watchSourceFiles } from "@/engine/sources";
import { deskDb } from "@/engine/datasets";
import { readReceipt } from "@/engine/desk";
import { shareState } from "@/engine/share";
import { deskContext } from "@/engine/view";
import { deskOnNetwork, publicDemo } from "@/lib/network";

// The desk shows what's stored right now, so nothing here is built ahead of time.
export const dynamic = "force-dynamic";

export default async function DeskLayout({ children }: { children: React.ReactNode }) {
  // Drafts dropped in the inbox by agents that can only write files land on the real desk, never on Larkmoor.
  if (!publicDemo()) {
    readInbox(deskDb());
    // Signed receipts' source files on this computer, looked at once a minute at most.
    watchSourceFiles(deskDb());
  }
  const { sample, company, db } = deskContext();
  // A go or no-go is a receipt, but it belongs to its rescue, so the menu marks Pilot rescue while it's open.
  const id = (await headers()).get("x-inkfast-path")?.match(/^\/receipts\/(r-[a-z0-9]+)$/)?.[1];
  const rescuePath = id && readReceipt(db, id)?.work.decides ? `/receipts/${id}` : undefined;
  const sharing = shareState();
  const network = deskOnNetwork();
  return (
    <DeskShell sample={sample} companyName={company.name} timeZone={company.time_zone} sharingUrl={sharing.on ? sharing.url : undefined} deskOnNetwork={network.on ? (network.until ?? true) : false} rescuePath={rescuePath} readOnly={publicDemo()}>
      {children}
    </DeskShell>
  );
}
