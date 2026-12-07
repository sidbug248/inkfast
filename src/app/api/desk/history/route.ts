import { refuseRead } from "@/engine/guard";
import { historyFacts } from "@/engine/history";
import { historyCsv } from "@/lib/history";

/** What the History screen shows, as a spreadsheet. A read like the screen itself: it changes nothing. */
export function GET(request: Request) {
  const reason = refuseRead(request);
  if (reason) return Response.json({ error: reason }, { status: 403 });
  const asked = Object.fromEntries(new URL(request.url).searchParams);
  const facts = historyFacts(asked);
  const day = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
  const lines = facts.days.flatMap((entry) => entry.lines.map((line) => ({ ...line, day: day(entry.day) })));
  return new Response(historyCsv(lines), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="receipts-history-${facts.week.start}.csv"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
