import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DecisionForm } from "@/components/DecisionForm";
import { readReceipt } from "@/engine/desk";
import { deskContext, rescueOnDesk } from "@/engine/view";
import { decisionTiming, todayIn } from "@/lib/rescue-plan";
import { isGap } from "@/lib/types";

export const metadata: Metadata = { title: "Go or no-go" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ replaces?: string | string[] }> };

/**
 * Week 4 of a rescue ends in a go or no-go, written on a receipt that a named approver signs like any other.
 * It lives under its rescue, so the menu shows where you are: Pilot rescue.
 */
export default async function DecidePage({ params, searchParams }: Props) {
  const { db, company, preset, people } = deskContext();
  if (people.length === 0) redirect("/setup?first=1");
  const decided = (await params).id;
  const { replaces } = await searchParams;
  // A replacement for a withdrawn decision starts from the old one's words. The old receipt is only read.
  const old = typeof replaces === "string" ? readReceipt(db, replaces) : undefined;
  const replacing = old && old.provenance === "live" && (old.status === "withdrawn" || old.withdrawn) && old.work.decides === decided ? old : undefined;
  const found = rescueOnDesk(decided);
  if (!found) notFound();
  if (found.state === "started") {
    const { report } = found;
    const standing = [report.because, report.breaks.length ? `${report.fixed} of ${report.breaks.length} breaks fixed so far.` : "Nothing on record is missing."].filter(Boolean);
    // The form says where in the plan today falls, so an early decision is made knowingly.
    const timing = decisionTiming(found.rescue.started!.week1, todayIn(found.now, company.time_zone));
    const open = report.breaks.length - report.fixed;
    const stands = open === 0 ? "Every break is fixed." : `${open} of ${report.breaks.length} breaks ${open === 1 ? "is" : "are"} still open.`;
    const timingNote =
      timing.when === "before"
        ? `Week 1 of the plan hasn't begun yet, and ${stands.charAt(0).toLowerCase()}${stands.slice(1)} You can decide now. The receipt will say it was written before week 1.`
        : timing.when === "during"
          ? `This is week ${timing.week} of the plan. ${stands} The receipt will say which week it was written in.`
          : `The plan's four weeks are over. ${stands}`;
    const old = replacing?.work.decides && replacing.outcome && !isGap(replacing.outcome) ? replacing.outcome.summary : undefined;
    return (
      <DecisionForm
        rescue={{ id: found.rescue.id, name: found.rescue.pilot.name }}
        people={people.map((person) => ({ name: person.name, can_sign: person.can_sign }))}
        policyName={preset.name}
        standing={standing}
        timing={timingNote}
        start={replacing?.work.decides ? { decision: replacing.work.decision, why: old, replaces: { id: replacing.id, title: replacing.work.title, reason: replacing.withdrawn?.reason } } : undefined}
      />
    );
  }
  // A rescue that hasn't started, or was set aside, has no decision to write yet. Its report says why.
  redirect(`/rescue/${found.rescue.id}`);
}
