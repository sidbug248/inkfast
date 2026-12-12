"use client";

import Link from "next/link";
import { Mascot } from "./Mascot";
import { useEffect, useRef, useState } from "react";
import { demo, useDemo } from "@/lib/demo-store";
import { dateOnly, money } from "@/lib/format";
import { playRustleSound, prepareAudio } from "@/lib/stamp-feedback";
import { isGap, type FieldKey, type Preset, type Receipt, type RescueFacts } from "@/lib/types";
import { AlertShape, GapShape } from "./Marks";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How long the paper takes to smooth out before the patches land. Matches the crumple animation. */
const SMOOTH_MS = 950;

const GAP_FIELDS: { key: FieldKey; word: string }[] = [
  { key: "made_with", word: "tools" },
  { key: "sources", word: "sources" },
  { key: "risk_tier", word: "tier" },
  { key: "checks", word: "checks" },
  { key: "approved_by", word: "approver" },
  { key: "cost", word: "cost" },
  { key: "outcome", word: "outcome" },
  { key: "next", word: "next step" },
];

const gapsIn = (receipt: Receipt) =>
  GAP_FIELDS.filter(({ key }) => {
    if (key === "risk_tier") return !!receipt.rebuilt?.tier_when_it_ran || isGap(receipt.risk_tier);
    const value = receipt[key as keyof Receipt];
    return isGap(value) || (key === "checks" && Array.isArray(value) && value.length === 0);
  }).map(({ word }) => word);

/** What a piece cost, or null if nobody recorded it. A missing cost is never $0. */
const costOf = (receipt: Receipt) => (isGap(receipt.cost) || receipt.cost.total_usd === undefined ? null : receipt.cost.total_usd);

export function RescueScreen({ rescue, receipts, policy }: { rescue: RescueFacts; receipts: Receipt[]; policy: Preset }) {
  const { pilot, break_points: breaks, plan, next } = rescue;
  const state = useDemo();
  const stampedCount = receipts.filter((r) => r.stamp).length;
  const [smoothing, setSmoothing] = useState(false);
  const [fresh, setFresh] = useState(false);
  const smoothAnim = useRef<SVGAnimateElement>(null);
  const displace = useRef<SVGFEDisplacementMapElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const rescued = state.rescued;

  const startRescue = () => {
    const audio = state.sound ? prepareAudio() : null;
    setFresh(true);
    if (prefersReducedMotion()) {
      demo.setRescued(true);
      window.setTimeout(() => result.current?.focus({ preventScroll: true }), 0);
      return;
    }
    setSmoothing(true);
    try {
      smoothAnim.current?.beginElement();
    } catch {
      displace.current?.setAttribute("scale", "0");
    }
    if (audio) playRustleSound(audio);
    window.setTimeout(() => {
      demo.setRescued(true);
      setSmoothing(false);
      window.setTimeout(() => result.current?.focus({ preventScroll: true }), 0);
    }, SMOOTH_MS);
  };

  // A reset crumples it again, with the displacement back where it started.
  useEffect(() => {
    if (!rescued) {
      setFresh(false);
      displace.current?.setAttribute("scale", "18");
    }
  }, [rescued]);

  const paperState = rescued ? " paper--rescued" : smoothing ? " paper--smoothing" : " paper--crumpled";

  return (
    <div className={`rescue${fresh ? " rescue--fresh" : ""}`}>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden focusable={false}>
        <defs>
          <filter id="crumple" x="-6%" y="-6%" width="112%" height="112%">
            <feTurbulence type="fractalNoise" baseFrequency="0.011 0.017" numOctaves="3" seed="5" result="paper" />
            <feDisplacementMap ref={displace} in="SourceGraphic" in2="paper" scale="18" xChannelSelector="R" yChannelSelector="G">
              <animate ref={smoothAnim} attributeName="scale" from="18" to="0" dur="0.9s" begin="indefinite" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.3 0 0.2 1" />
            </feDisplacementMap>
          </filter>
        </defs>
      </svg>

      <section className="rescue-verdict" aria-labelledby="rescue-answer">
        <p className="question">Can the {pilot.name} pilot be saved?</p>
        <h1 id="rescue-answer" className="answer answer--long">
          {pilot.verdict}
        </h1>
        <p className="home-detail rescue-because">{pilot.because}</p>
        <div className="rescue-next">
          <p className="rail-label">What happens next</p>
          <p className="field-main">{next.action}</p>
          <p>
            {next.owner} owns this step. Due {dateOnly(next.by)}.
          </p>
        </div>
        <div className="rescue-actions">
          {!rescued && !smoothing && (
            <button type="button" className="button button--primary" onClick={startRescue}>
              Start the rescue
            </button>
          )}
          <p role="status" className="rescue-result" tabIndex={-1} ref={result} data-testid="rescue-result">
            {rescued ? `Rescue plan laid out. ${breaks.length} fixes, one per week.` : ""}
          </p>
          {rescued && (
            <button type="button" className="text-button" onClick={() => demo.setRescued(false)}>
              Crumple it again
            </button>
          )}
        </div>
      </section>

      <div className="rescue-roll">
        <section className={`paper${paperState}`} aria-labelledby="pilot-title" data-testid="pilot">
          <div className="creases" aria-hidden />
          <div className="receipt-head">
            <h2 id="pilot-title">{pilot.name}</h2>
            <p>{pilot.purpose}</p>
          </div>
          <dl className="fields">
            <div>
              <dt>Started</dt>
              <dd>
                {dateOnly(pilot.started)}, in {pilot.team}
              </dd>
            </div>
            <div>
              <dt>Last touched</dt>
              <dd>
                <span className="field-main">{dateOnly(pilot.last_activity)}</span>
                <p className="gap-note alert-line">
                  <AlertShape />
                  <span>
                    Stalled for {pilot.days_quiet} days
                    <span>The {policy.name} policy flags a pilot after {policy.stall_days} days.</span>
                  </span>
                </p>
              </dd>
            </div>
            <div>
              <dt>Spent</dt>
              <dd>
                <span className="field-main figure">{money(pilot.spend_usd)}</span>
                <p className="gap-note alert-line">
                  <AlertShape />
                  <span>
                    Over budget
                    <span>
                      {money(pilot.spend_usd - pilot.budget_usd)} over its {money(pilot.budget_usd)} budget.
                    </span>
                  </span>
                </p>
              </dd>
            </div>
            <div>
              <dt>Imported</dt>
              <dd>
                {pilot.imported.documents} documents, {pilot.imported.prompts} prompts, {pilot.imported.outputs} outputs and{" "}
                {pilot.imported.invoices} invoices.
              </dd>
            </div>
            {breaks.map((item, index) => (
              <div key={item.id} className="row--hole" data-break={item.id} style={{ "--patch": index } as React.CSSProperties}>
                <dt>{item.field}</dt>
                <dd>
                  <span className="hole" aria-hidden />
                  <span className="hole-label">
                    <GapShape />
                    {item.gap}
                  </span>
                  {rescued && (
                    <span className="patch">
                      <span className="sr-only">Fix, </span>Week {item.week}: {item.fix}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="paper" aria-labelledby="breaks-title">
          <div className="title-with-mascot">
            <h2 id="breaks-title" className="paper-title">
              Where it broke
            </h2>
            <Mascot pose="pose-missing-evidence" size="sm" />
          </div>
          <ul>
            {breaks.map((item) => (
              <li key={item.id} className="break-point">
                <h3 className="gap-title">
                  <GapShape />
                  {item.gap}
                </h3>
                <p>{item.what_happened}</p>
                <p>
                  <span className="field-main">The fix:</span> {item.fix}
                </p>
                <p className="field-note">
                  <Link href={`/receipts/${item.receipt}`}>See the receipt for this break, {item.receipt.toUpperCase()}</Link>
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section className="paper" aria-labelledby="plan-title">
          <h2 id="plan-title" className="paper-title">
            Four weeks to a go or no-go
          </h2>
          <ol className="week-plan">
            {plan.map((week) => (
              <li key={week.week} className="week">
                <div className="week-name">
                  <span className="field-main">Week {week.week}</span>
                  <span className="field-note block">{week.dates}</span>
                </div>
                <div>
                  <h3 className="week-goal">{week.goal}</h3>
                  <p>{week.detail}</p>
                  <p className="field-note">
                    {week.owner} owns this week. Done when: {week.done_when}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="paper" aria-labelledby="trail-title">
          <h2 id="trail-title" className="paper-title">
            The trail, rebuilt
          </h2>
          <p className="trail-intro">
            {receipts.length} receipts rebuilt from what the pilot left behind. {stampedCount === 0 ? "None were ever signed." : ""} Gaps are
            marked, not guessed.
          </p>
          <ol className="trail">
            {receipts.map((receipt) => {
              const gaps = gapsIn(receipt);
              return (
                <li key={receipt.id} className="line">
                  <Link href={`/receipts/${receipt.id}`} data-line-link>
                    {receipt.work.title}
                  </Link>
                  {costOf(receipt) === null ? <span className="line-status">Not recorded</span> : <span className="line-status figure">{money(costOf(receipt)!)}</span>}
                  <span className="line-sub">
                    {dateOnly(receipt.created_at)}. Missing: {gaps.join(", ")}.
                  </span>
                </li>
              );
            })}
          </ol>
          <dl className="totals" aria-label="Totals">
            <div>
              <dt>Total rebuilt spend</dt>
              <dd>{money(receipts.reduce((sum, r) => sum + (costOf(r) ?? 0), 0))}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
