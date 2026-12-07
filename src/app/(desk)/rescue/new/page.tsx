import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RescueImport } from "@/components/RescueImport";
import { deskContext, rescueOnDesk } from "@/engine/view";
import { rescueKinds as kinds } from "@/lib/policies";

export const metadata: Metadata = { title: "Bring in a stalled pilot" };

type Props = { searchParams: Promise<{ again?: string | string[] }> };

export default async function NewRescuePage({ searchParams }: Props) {
  const { sample, people, preset } = deskContext();
  if (sample) {
    return (
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Which pilot are you rescuing?</p>
          <h1 id="answer" className="answer answer--long">
            Larkmoor is a sample.
          </h1>
        </div>
        <p className="home-detail">Bring a real pilot in on your own desk. Larkmoor&apos;s rescue stays as it is.</p>
        <div className="action-row">
          <Link className="button" href="/rescue">
            Back to Larkmoor&apos;s rescue
          </Link>
        </div>
      </section>
    );
  }
  if (!people.length) {
    return (
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Which pilot are you rescuing?</p>
          <h1 id="answer" className="answer answer--long">
            Add your people first.
          </h1>
        </div>
        <p className="home-detail">Someone on your desk leads the rescue and owns each week, so your people come first. An import never adds anyone.</p>
        <div className="action-row">
          <Link className="button button--primary" href="/setup">
            Add your people in Setup
          </Link>
        </div>
      </section>
    );
  }
  // Bringing a pilot in again starts from its rescue. One that was set aside or has a signed decision doesn't change, so its report says so instead.
  const { again } = await searchParams;
  const found = typeof again === "string" ? rescueOnDesk(again) : null;
  if (found && (found.state === "set_aside" || found.report.decision)) redirect(`/rescue/${found.rescue.id}`);
  const pilot = found?.rescue.pilot;
  return <RescueImport people={people} kinds={kinds} preset={preset} again={found && pilot ? { id: found.rescue.id, name: pilot.name, purpose: pilot.purpose, team: pilot.team, lead: pilot.lead, budget: pilot.budget_usd } : undefined} />;
}
