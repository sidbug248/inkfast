import type { Metadata } from "next";
import { HistoryScreen } from "@/components/HistoryScreen";
import { historyFacts } from "@/engine/history";

export const metadata: Metadata = { title: "History" };

type Props = { searchParams: Promise<{ week?: string; who?: string; what?: string; tests?: string; waiting?: string }> };

export default async function HistoryPage({ searchParams }: Props) {
  const asked = await searchParams;
  const facts = historyFacts(asked);
  return (
    <HistoryScreen
      week={facts.week}
      isCurrent={facts.isCurrent}
      days={facts.days}
      total={facts.total}
      count={facts.count}
      people={facts.people}
      who={facts.who}
      what={facts.what}
      groups={facts.groups}
      earlier={facts.earlier}
      later={facts.later}
      tests={facts.tests}
      hiddenTests={facts.hiddenTests}
      waiting={facts.waiting}
      waitingNames={facts.waitingNames}
    />
  );
}
