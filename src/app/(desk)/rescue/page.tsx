import type { Metadata } from "next";
import Link from "next/link";
import { RescueDoor } from "@/components/RescueDoor";
import { RescueReport } from "@/components/RescueReport";
import { RescueScreen } from "@/components/RescueScreen";
import { SetAside } from "@/components/SetAside";
import { deskRescues, rescueFacts, rescueOnDesk } from "@/engine/view";
import { countWord, todayIn } from "@/lib/rescue-plan";

export const metadata: Metadata = { title: "Pilot rescue" };

type Props = { searchParams: Promise<{ aside?: string | string[] }> };

export default async function RescuePage({ searchParams }: Props) {
  const facts = rescueFacts();
  if (facts) return <RescueScreen rescue={facts.rescue} receipts={facts.receipts} policy={facts.preset} />;
  const desk = deskRescues();
  // Straight after a rescue is set aside, the screen says so, and where it went.
  const { aside: justAside } = await searchParams;
  const done = desk?.aside.find((one) => one.id === justAside);
  const said = (now: string) =>
    done ? (
      <p className="aside-done" role="status" data-testid="aside-done">
        <span className="field-main">{done.name} was set aside.</span> It&apos;s listed under Set aside, with your reason. {now} <a href="#aside-title">Go to Set aside</a>
      </p>
    ) : null;
  if (!desk || desk.rescues.length === 0) {
    return (
      <>
        {said("No other pilot is on your desk.")}
        <RescueDoor aside={desk?.aside ?? []} />
      </>
    );
  }
  // One pilot opens straight to its report. Two or more get a list first.
  const all = desk.rescues.map((row) => rescueOnDesk(row.doc.id)!);
  if (all.length === 1) {
    const [one] = all;
    return (
      <>
        {said(`The report below is for your other pilot, ${one.rescue.pilot.name}, not the one you set aside.`)}
        <RescueReport rescue={one.rescue} receipts={one.receipts} report={one.report} people={one.people.map((p) => p.name)} approvers={one.people.filter((p) => p.can_sign).map((p) => p.name)} policy={one.preset} aside={desk.aside} earlier={one.earlier} />
      </>
    );
  }
  // A pilot with a signed go or no-go is decided. One that's started and not decided is under way.
  const decided = all.filter((one) => one.report.decision).length;
  const started = all.filter((one) => one.report.started && !one.report.decision).length;
  const Count = (n: number) => countWord(n).replace(/^./, (c) => c.toUpperCase());
  const standing =
    decided === 0
      ? started === 0
        ? "No rescue has started."
        : started === 1
          ? "One rescue has started."
          : `${Count(started)} rescues have started.`
      : started === 0
        ? `${Count(decided)} ${decided === 1 ? "is" : "are"} decided.`
        : `${Count(started)} ${started === 1 ? "is" : "are"} under way, and ${countWord(decided)} ${decided === 1 ? "is" : "are"} decided.`;
  const today = todayIn(desk.now, desk.company.time_zone);
  const weekOf = (one: (typeof all)[number]) => {
    const index = one.report.weeks.findIndex((week) => today <= week.to);
    if (today < one.report.weeks[0].from) return "Starts " + new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${one.report.weeks[0].from}T12:00:00Z`));
    return index === -1 ? "Past week 4" : `Week ${index + 1} of 4`;
  };
  return (
    <>
    {said("Your other pilots are below.")}
    <div className="rescue-list">
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Where do your pilots stand?</p>
          <h1 id="answer" className="answer answer--long">
            {Count(all.length)}. {standing}
          </h1>
        </div>
        <div className="action-row">
          <Link className="button" href="/rescue/new">
            Bring in another pilot
          </Link>
        </div>
      </section>
      <section className="paper" aria-label="Your pilots">
        <ol className="trail">
          {all.map((one) => (
            <li key={one.rescue.id} className="line">
              <Link href={`/rescue/${one.rescue.id}`} data-line-link>
                {one.rescue.pilot.name}
              </Link>
              <span className="line-status">{one.report.decision ? (one.report.decision.choice === "go" ? "Decided: go" : one.report.decision.choice === "no_go" ? "Decided: no-go" : "Decided") : one.report.started ? weekOf(one) : "Not started"}</span>
              <span className="line-sub">
                {one.rescue.pilot.lead} leads. {one.report.breaks.length ? `Broke in ${countWord(one.report.breaks.length)} ${one.report.breaks.length === 1 ? "place" : "places"}.` : "Nothing on record is missing."}
                {one.report.facts.days_quiet !== null ? ` Quiet for ${one.report.facts.days_quiet} ${one.report.facts.days_quiet === 1 ? "day" : "days"}${one.report.started ? " before the rescue" : ""}.` : ""}
              </span>
            </li>
          ))}
        </ol>
      </section>
      <SetAside rescues={desk.aside} />
    </div>
    </>
  );
}
