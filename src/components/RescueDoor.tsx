"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { deskPost } from "@/lib/desk-api";
import { countWord } from "@/lib/rescue-plan";
import { TemplateButton } from "./RescueImport";
import { SetAside, type AsideRescue } from "./SetAside";

/** Pilot rescue on your own desk, before anything is brought in: a door, and what to have ready. */
export function RescueDoor({ aside = [] }: { aside?: AsideRescue[] }) {
  const router = useRouter();
  const lookAround = async () => {
    const reply = await deskPost("/api/desk/viewing", { viewing: "demo" });
    if (reply.ok) router.refresh();
  };
  return (
    <div className="rescue-door">
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Which of your pilots are stalled?</p>
          <h1 id="answer" className="answer answer--long">
            {aside.length === 0 ? "None brought in yet." : `None right now. ${countWord(aside.length).replace(/^./, (c) => c.toUpperCase())} ${aside.length === 1 ? "was" : "were"} set aside.`}
          </h1>
        </div>
        <p className="home-detail">Bring in what a stalled pilot left behind. Inkfast rebuilds its trail on this computer and shows where it broke.</p>
        <div className="action-row">
          <Link className="button button--primary" href="/rescue/new">
            Bring in a stalled pilot
          </Link>
          <button type="button" className="button" onClick={lookAround}>
            See a sample rescue
          </button>
        </div>
      </section>
      <section className="paper" aria-labelledby="ready-title">
        <h2 id="ready-title" className="paper-title">
          What to have ready
        </h2>
        <ul className="line-list ready-list">
          <li>
            <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false">
              <circle cx="9" cy="9" r="3" fill="currentColor" />
            </svg>
            <span>The pilot&apos;s folder, if there is one. Any kind of file.</span>
          </li>
          <li>
            <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false">
              <circle cx="9" cy="9" r="3" fill="currentColor" />
            </svg>
            <span>A spreadsheet of the work it did, if anyone kept one.</span>
          </li>
          <li>
            <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false">
              <circle cx="9" cy="9" r="3" fill="currentColor" />
            </svg>
            <span>A spreadsheet of what it spent, if there is one.</span>
          </li>
        </ul>
        <p className="rail-actions">
          <TemplateButton className="button button--quiet" />
        </p>
        <p className="field-note">None of it leaves this computer. Whatever&apos;s missing becomes part of the rescue.</p>
      </section>
      <SetAside rescues={aside} />
    </div>
  );
}
