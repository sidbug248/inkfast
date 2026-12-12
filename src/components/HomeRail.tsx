"use client";

import { isTest } from "@/lib/policies";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { compact, dateNoYear, dateOnly } from "@/lib/format";
import { railTickets, spikeOrder, workLine } from "@/lib/rail";
import { playTickSound, prepareAudio } from "@/lib/stamp-feedback";
import type { DeskAlerts } from "@/lib/alerts";
import { isGap, type Receipt } from "@/lib/types";
import { AlertShape, StatusMark, TierMark, TestMark } from "./Marks";
import { Mascot } from "./Mascot";
import { CountUp } from "./CountUp";
import { MiniSeal } from "./Seal";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Each ticket hangs a little differently. The angle comes from the id, so it never changes under you. */
const tilt = (id: string) => {
  const n = parseInt(id.replace(/\D/g, ""), 10) || 0;
  return ((n % 5) - 2) * 0.7;
};

function Ticket({
  receipt,
  alerts,
  spiked,
  index,
  landing,
  itemRef,
}: {
  receipt: Receipt;
  alerts: DeskAlerts;
  spiked: boolean;
  index?: number;
  landing?: boolean;
  itemRef?: React.Ref<HTMLLIElement>;
}) {
  const line = workLine(receipt);
  const style = spiked ? ({ "--n": index } as React.CSSProperties) : ({ "--tilt": `${tilt(receipt.id)}deg` } as React.CSSProperties);
  return (
    <li className={`ticket${spiked ? " ticket--spiked" : ""}`} style={style} ref={itemRef} data-ticket={receipt.id}>
      <span className={spiked ? "pinhole" : "clip"} aria-hidden />
      <span className="ticket-top">
        <span className="ticket-name">
          <Link href={`/receipts/${receipt.id}`} data-line-link className="ticket-title">
            {receipt.work.title}
          </Link>
          {isTest(receipt) && <TestMark />}
        </span>
        <span className="ticket-status">
          <StatusMark status={receipt.status} label={receipt.status === "waiting" ? "Waiting" : undefined} />
        </span>
      </span>
      {line && <span className="ticket-sub">{line}</span>}
      <span className="ticket-tier">{!isGap(receipt.risk_tier) && <TierMark level={receipt.risk_tier.level} suffix=" risk" />}</span>
      {(alerts[receipt.id] ?? []).map((alert) => (
        <span className="line-alert" key={alert.kind}>
          <AlertShape />
          <span>{alert.note}</span>
        </span>
      ))}
      {receipt.stamp && <MiniSeal stamp={receipt.stamp} landing={landing} />}
    </li>
  );
}

/** Signed work that was taken back. It comes off the spike, and it doesn't vanish. */
export function WithdrawnList({ pulled, dropped = [] }: { pulled: Receipt[]; dropped?: Receipt[] }) {
  return (
    <>
      <WithdrawnGroup receipts={pulled} title="Withdrawn after signing" id="withdrawn-title" testId="withdrawn-list" />
      <WithdrawnGroup receipts={dropped} title="Withdrawn before signing" id="dropped-title" testId="dropped-list" />
    </>
  );
}

function WithdrawnGroup({ receipts: pulled, title, id, testId }: { receipts: Receipt[]; title: string; id: string; testId: string }) {
  if (!pulled.length) return null;
  return (
    <section className="paper withdrawn-list" aria-labelledby={id} data-testid={testId}>
      <h2 id={id} className="kitchen-title">
        {title}
      </h2>
      <ul>
        {pulled.map((receipt) => (
          <li key={receipt.id}>
            <Link href={`/receipts/${receipt.id}`} data-line-link>
              {receipt.work.title}
            </Link>
            {isTest(receipt) && <> <TestMark /></>}
            {receipt.withdrawn && (
              <span className="field-note block">
                {receipt.withdrawn.by} withdrew this on {dateOnly(receipt.withdrawn.at)}.{receipt.status === "withdrawn" ? " Nobody had signed it." : ""}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type Props = {
  open: Receipt[];
  stamped: Receipt[];
  pulled: Receipt[];
  dropped: Receipt[];
  total: number;
  companyName: string;
  week: { start: string; end: string };
  /** A receipt stamped just before coming here. It lifts off the rail and drops onto the spike. */
  justStamped: string | null;
  onFlown: () => void;
  sound: boolean;
  alerts: DeskAlerts;
};

type Phase = "hanging" | "flying" | "done";

export function HomeRail({ open, stamped, pulled, dropped, total, companyName, week, justStamped, onFlown, sound, alerts }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [phase, setPhase] = useState<Phase>("done");
  const [flyingId, setFlyingId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const flyer = useRef<HTMLLIElement>(null);
  const from = useRef<DOMRect | null>(null);
  const spikeEl = useRef<HTMLElement>(null);

  // The store loads after hydration, so the ticket that just landed is picked up before paint.
  useLayoutEffect(() => {
    if (justStamped && !flyingId) {
      setFlyingId(justStamped);
      setPhase("hanging");
    }
    // Once per stamped receipt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justStamped]);

  const flying = phase === "done" ? null : stamped.find((r) => r.id === flyingId) ?? null;
  // While it flies, the stamped ticket is still drawn on the rail, with its new stamp landing on it.
  const onRail = flying && phase === "hanging" ? [flying, ...open] : open;
  const onSpike = spikeOrder(flying && phase === "hanging" ? stamped.filter((r) => r.id !== flying.id) : stamped);
  const { shown, folded } = railTickets(onRail, expanded);
  // The tally counts real work, like the headline. Tests hang on the rail, marked, and are counted apart.
  const waiting = open.filter((r) => r.status === "waiting" && !isTest(r)).length;
  const needsFix = open.filter((r) => r.status === "needs_fix" && !isTest(r)).length;
  const tests = [...open, ...stamped, ...pulled, ...dropped].filter(isTest).length;

  // The flight, once. Reduced motion skips straight to the spike; the status line is spoken either way.
  useEffect(() => {
    if (!flying) return;
    setStatus(`${flying.work.title} stamped. ${compact(waiting)} waiting, ${compact(stamped.length)} stamped.`);
    if (prefersReducedMotion()) {
      setPhase("done");
      onFlown();
      return;
    }
    const lift = window.setTimeout(() => {
      from.current = flyer.current?.getBoundingClientRect() ?? null;
      setPhase("flying");
    }, 560);
    return () => window.clearTimeout(lift);
    // Runs once for the receipt that just landed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flying?.id]);

  // First, last, invert, play: the ticket is now in the spike's list, so slide it in from where it hung.
  useLayoutEffect(() => {
    if (phase !== "flying") return;
    const el = flyer.current;
    const start = from.current;
    if (!el || !start) {
      setPhase("done");
      onFlown();
      return;
    }
    const end = el.getBoundingClientRect();
    el.style.transition = "none";
    el.style.transform = `translate(${start.left - end.left}px, ${start.top - end.top}px) rotate(-2deg) scale(1.03)`;
    el.classList.add("ticket--flying");
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = "";
    const land = window.setTimeout(() => {
      el.classList.remove("ticket--flying");
      spikeEl.current?.classList.add("spike--hit");
      if (sound) {
        const audio = prepareAudio();
        if (audio) playTickSound(audio);
      }
      setPhase("done");
      onFlown();
    }, 720);
    return () => window.clearTimeout(land);
    // The flight plays once per phase change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <div className="kitchen">
      <p role="status" className="sr-only" data-testid="home-status">
        {status}
      </p>

      <section className="ticket-rail" aria-labelledby="rail-title">
        <h2 id="rail-title" className="kitchen-title">
          Still open
        </h2>
        <div className="rail-bar" aria-hidden />
        {onRail.length === 0 ? (
          <div className="empty-state">
            <Mascot pose="pose-off-duty" />
            <p className="rail-empty">{pulled.length + dropped.length > 0 ? "Nothing hangs here. Nothing is waiting for a stamp." : "Nothing hangs here. Every receipt this week is stamped."}</p>
          </div>
        ) : (
          <ul className="tickets">
            {shown.map((receipt) => (
              <Ticket
                key={receipt.id}
                receipt={receipt}
                alerts={alerts}
                spiked={false}
                landing={receipt.id === flying?.id}
                itemRef={receipt.id === flying?.id ? flyer : undefined}
              />
            ))}
            {folded.length > 0 && (
              <li className="ticket ticket--more">
                <span className="clip" aria-hidden />
                <button type="button" className="ticket-more" onClick={() => setExpanded(true)}>
                  +{compact(folded.length)} more
                  <span className="ticket-sub block">Open the rest of the rail</span>
                </button>
              </li>
            )}
          </ul>
        )}
      </section>

      <div className="spike-area">
        <section className="spike" aria-labelledby="spike-title" ref={spikeEl} style={{ "--count": onSpike.length } as React.CSSProperties}>
          <h2 id="spike-title" className="kitchen-title">
            Stamped
          </h2>
          <div className="pin" aria-hidden />
          {onSpike.length === 0 ? (
            <p className="rail-empty">Nothing on the spike yet.</p>
          ) : (
            <ol className="spiked">
              {[...onSpike].reverse().map((receipt, index) => (
                <Ticket
                  key={receipt.id}
                  receipt={receipt}
                  alerts={alerts}
                  spiked
                  index={index}
                  itemRef={receipt.id === flying?.id && phase === "flying" ? flyer : undefined}
                />
              ))}
            </ol>
          )}
        </section>

        <WithdrawnList pulled={pulled} dropped={dropped} />

        <section className="paper zreport" aria-labelledby="zreport-title">
          <h2 id="zreport-title" className="receipt-meta">
            Z report
          </h2>
          <p className="receipt-meta">
            {companyName}. {dateNoYear(week.start)} to {dateOnly(week.end)}.
          </p>
          <dl className="totals" aria-label="Totals">
            <div>
              <dt>Stamped</dt>
              <dd><CountUp value={stamped.filter((r) => !isTest(r)).length} /></dd>
            </div>
            <div>
              <dt>Waiting for a stamp</dt>
              <dd><CountUp value={waiting} /></dd>
            </div>
            <div>
              <dt>Needs a fix</dt>
              <dd><CountUp value={needsFix} /></dd>
            </div>
            {pulled.length > 0 && (
              <div>
                <dt>Withdrawn after signing</dt>
                <dd><CountUp value={pulled.length} /></dd>
              </div>
            )}
            {dropped.length > 0 && (
              <div>
                <dt>Withdrawn before signing</dt>
                <dd><CountUp value={dropped.length} /></dd>
              </div>
            )}
            <div>
              <dt>All receipts this week</dt>
              <dd><CountUp value={total - tests} /></dd>
            </div>
            {tests > 0 && (
              <div data-testid="tally-tests">
                <dt>Test receipts, not counted</dt>
                <dd><CountUp value={tests} /></dd>
              </div>
            )}
          </dl>
        </section>
      </div>
    </div>
  );
}
