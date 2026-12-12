"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { deskPost } from "@/lib/desk-api";
import { Mascot } from "./Mascot";

/** A fresh desk opens here, not on someone else's sample. */
export function FirstRun() {
  const router = useRouter();
  const lookAround = async () => {
    const reply = await deskPost("/api/desk/viewing", { viewing: "demo" });
    if (reply.ok) router.refresh();
  };
  return (
    <div className="home">
      <section className="home-verdict" aria-labelledby="answer">
        <Mascot pose="pose-hello" size="lg" />
        <div>
          <p className="question">Can I trust what AI did this week?</p>
          <h1 id="answer" className="answer">
            Nothing to check yet.
          </h1>
        </div>
        <p className="home-detail">Make your first receipt. It takes about five minutes, and you&apos;ll need the work and where it came from.</p>
        <div className="action-row">
          <Link className="button button--primary" href="/receipts/new">
            Make your first receipt
          </Link>
          <Link className="button" href="/rescue/new">
            Rescue a stalled pilot
          </Link>
          <button type="button" className="button" onClick={lookAround}>
            Look around with Larkmoor
          </button>
        </div>
        <p className="field-note">Larkmoor is a made-up company, there to show how Inkfast works. Nothing you do there touches your own desk.</p>
      </section>
      <div className="home-side">
        <div className="kitchen">
          <section className="ticket-rail" aria-labelledby="rail-title">
            <h2 id="rail-title" className="kitchen-title">
              Still open
            </h2>
            <div className="rail-bar" aria-hidden />
            <div className="empty-state">
              <Mascot pose="main-mascot-footprints" />
              <p className="rail-empty">Nothing hangs here yet. Open work hangs on this rail until someone signs it.</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
