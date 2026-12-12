"use client";

import { isTest } from "@/lib/policies";
import Link from "next/link";
import { demo, useDemo } from "@/lib/demo-store";
import { compact, countWord, dateNoYear, dateOnly, plural } from "@/lib/format";
import { alertLine, type DeskAlerts } from "@/lib/alerts";
import { workLine } from "@/lib/rail";
import { isGap, type Preset, type Receipt } from "@/lib/types";
import type { Week } from "@/lib/week";
import { verdictFor, type Verdict } from "@/lib/verdict";
import { waitingOn, waitingWords } from "@/lib/waiting";
import { HomeRail, WithdrawnList } from "./HomeRail";
import { Mascot } from "./Mascot";
import { CountUp } from "./CountUp";
import { AlertShape, StatusMark, StatusShape, TierMark, TestMark } from "./Marks";

function Line({ receipt, alerts }: { receipt: Receipt; alerts: DeskAlerts }) {
  const line = workLine(receipt);
  return (
    <li className="line">
      <Link href={`/receipts/${receipt.id}`} data-line-link>
        {receipt.work.title}
      </Link>
      <span className="line-status">
        <StatusMark status={receipt.status} />
      </span>
      {line && <span className="line-sub">{line}</span>}
      <span className="line-tier">
        {!isGap(receipt.risk_tier) && <TierMark level={receipt.risk_tier.level} suffix=" risk" />}
        {isTest(receipt) && <TestMark />}
      </span>
      {(alerts[receipt.id] ?? []).map((alert) => (
        <span className="line-alert" key={alert.kind}>
          <AlertShape />
          <span>{alert.note}</span>
        </span>
      ))}
    </li>
  );
}

/** The week as one long till roll: the list view. */
function Roll({ verdict, open, total, companyName, week, alerts }: { verdict: Verdict; open: Receipt[]; total: number; companyName: string; week: Week; alerts: DeskAlerts }) {
  const tests = [...verdict.waiting, ...verdict.needsFix, ...verdict.stamped, ...verdict.pulled, ...verdict.dropped].filter(isTest).length;
  return (
    <section className="paper roll" aria-label="This week's receipts">
      <div className="roll-head">
        <strong>{companyName}</strong>
        <span className="muted">
          Week of {dateNoYear(week.start)} to {dateOnly(week.end)}
        </span>
      </div>
      {open.length > 0 && (
        <>
          <h2>Still open</h2>
          <ul>
            {open.map((r) => (
              <Line key={r.id} receipt={r} alerts={alerts} />
            ))}
          </ul>
        </>
      )}
      <h2>Stamped</h2>
      <ul>
        {verdict.stamped.map((r) => (
          <Line key={r.id} receipt={r} alerts={alerts} />
        ))}
      </ul>
      <WithdrawnList pulled={verdict.pulled} dropped={verdict.dropped} />
      <dl className="totals" aria-label="Totals">
        <div>
          <dt>Stamped</dt>
          <dd><CountUp value={verdict.stamped.filter((r) => !isTest(r)).length} /></dd>
        </div>
        <div>
          <dt>Waiting for a stamp</dt>
          <dd><CountUp value={verdict.waiting.filter((r) => !isTest(r)).length} /></dd>
        </div>
        <div>
          <dt>Needs a fix</dt>
          <dd><CountUp value={verdict.needsFix.filter((r) => !isTest(r)).length} /></dd>
        </div>
        {verdict.pulled.length > 0 && (
          <div>
            <dt>Withdrawn after signing</dt>
            <dd><CountUp value={verdict.pulled.length} /></dd>
          </div>
        )}
        {verdict.dropped.length > 0 && (
          <div>
            <dt>Withdrawn before signing</dt>
            <dd><CountUp value={verdict.dropped.length} /></dd>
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
  );
}

/**
 * lapsedEarlier: signed work from an earlier week whose approved exception ran out. It isn't this week's work, so it
 * stays off the list, but Home names it until someone renews it.
 */
type Signer = { name: string; can_sign: boolean };

export function HomeScreen({ receipts: week, companyName, week: weekRange, alerts: everyAlert, rebuilt = 0, lapsedEarlier = [], preset, signers = [] }: { receipts: Receipt[]; companyName: string; week: Week; alerts: DeskAlerts; rebuilt?: number; lapsedEarlier?: { id: string; title: string }[]; preset?: Preset; signers?: Signer[] }) {
  const state = useDemo();
  // "Waiting on me" narrows the rail or list to one person's work. The answer above stays about the whole week.
  const names = signers.map((person) => person.name);
  const me = state.who && names.includes(state.who) ? state.who : "";
  const found = state.mine && me && preset ? waitingOn(week, me, signers, preset) : null;
  const shownWeek = found ? week.filter((receipt) => found.sign.includes(receipt) || found.fix.includes(receipt) || found.next.includes(receipt)) : week;
  // The rail shows every receipt, tests included and labelled. The week's answer is about real work only.
  const verdict = verdictFor(week);
  const tests = week.filter(isTest);
  const real = tests.length ? verdictFor(week.filter((receipt) => !isTest(receipt))) : verdict;
  const alerts: DeskAlerts = Object.fromEntries(Object.entries(everyAlert).filter(([id]) => week.some((receipt) => receipt.id === id)));
  const alertWords = alertLine(alerts);
  const thin = Object.values(alerts).flat().filter((alert) => alert.kind === "thin").length;
  const moved = Object.values(alerts).flat().filter((alert) => alert.kind === "moved").length;
  const lapsedHere = Object.values(alerts).flat().filter((alert) => alert.kind === "lapsed").length;
  const lapsed = lapsedHere + lapsedEarlier.length;
  // "Yes" would be about signatures alone. With signed work that has nothing on record behind it, the answer says so instead.
  const answer =
    thin && real.answer.startsWith("Yes.")
      ? `Nothing went out unsigned. ${countWord(thin)} signed ${plural(thin, "receipt is", "receipts are")} missing ${plural(thin, "its", "their")} sources or checks.`
      : real.answer;
  const thinWords = thin ? `${real.answer.startsWith("Yes.") ? "" : `${countWord(thin)} signed ${plural(thin, "receipt is", "receipts are")} missing ${plural(thin, "its", "their")} sources or checks. `}The note on ${plural(thin, "it", "each")} says which is missing.` : "";
  const side = found ? verdictFor(shownWeek) : verdict;
  const open = [...side.waiting, ...side.needsFix];
  const firstWaiting = real.waiting[0];
  const listView = state.view === "list";
  // The receipt stamped just before coming here, if it is still here to fly.
  const justStamped = state.lastStamped && side.stamped.some((r) => r.id === state.lastStamped) ? state.lastStamped : null;

  return (
    <div className="home">
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Can I trust what AI did this week?</p>
          <h1 id="answer" className={`answer${answer.length > 60 ? " answer--long" : ""}`} data-thin={thin ? "" : undefined}>
            {answer}
          </h1>
        </div>
        <p className="home-detail" data-testid="verdict-detail">
          {real.detail}
        </p>
        {alertWords && (
          <p className="gap-note alert-line">
            <AlertShape />
            <span data-testid="alert-line">{alertWords}</span>
          </p>
        )}
        {thinWords && (
          <p className="gap-note alert-line">
            <AlertShape />
            <span data-testid="thin-line">{thinWords}</span>
          </p>
        )}
        {moved > 0 && (
          <p className="gap-note alert-line">
            <AlertShape />
            <span data-testid="moved-line">
              {countWord(moved)} signed {plural(moved, "receipt has a source", "receipts have sources")} that changed after signing. The note on {plural(moved, "it", "each")} says which.
            </span>
          </p>
        )}
        {lapsed > 0 && (
          <p className="gap-note alert-line">
            <AlertShape />
            <span data-testid="lapsed-line">
              {countWord(lapsed)} signed {plural(lapsed, "receipt has an approved exception", "receipts have approved exceptions")} that ran out. The note on {plural(lapsed, "it", "each")} says how to renew {plural(lapsed, "it", "them")}.
              {lapsedEarlier.length > 0 && (
                <>
                  {" "}
                  {lapsedHere ? `${countWord(lapsedEarlier.length)} ${plural(lapsedEarlier.length, "is", "are")} from an earlier week:` : `From an earlier week:`}{" "}
                  {lapsedEarlier.map((receipt, index) => (
                    <span key={receipt.id}>
                      {index > 0 && (index === lapsedEarlier.length - 1 ? " and " : ", ")}
                      <Link href={`/receipts/${receipt.id}`} data-testid="lapsed-earlier">
                        {receipt.title}
                      </Link>
                    </span>
                  ))}
                  .
                </>
              )}
            </span>
          </p>
        )}
        {real.pulled.length > 0 && (
          <p className="gap-note alert-line">
            <StatusShape status="withdrawn" />
            <span data-testid="withdrawn-line">
              {countWord(real.pulled.length)} signed {plural(real.pulled.length, "receipt was", "receipts were")} withdrawn.
            </span>
          </p>
        )}
        {real.dropped.length > 0 && (
          <p className="gap-note alert-line">
            <StatusShape status="withdrawn" />
            <span data-testid="dropped-line">
              {countWord(real.dropped.length)} {plural(real.dropped.length, "receipt was", "receipts were")} withdrawn before anyone signed {plural(real.dropped.length, "it", "them")}.
            </span>
          </p>
        )}
        {rebuilt > 0 && (
          <p className="field-note" data-testid="left-out-line">
            Not counted here: {countWord(rebuilt).toLowerCase()} {plural(rebuilt, "receipt", "receipts")} rebuilt from a stalled pilot. {plural(rebuilt, "It's", "They're")} on <Link href="/rescue">Pilot rescue</Link>.
          </p>
        )}
        {tests.length > 0 && (
          <p className="test-note">
            <TestMark testId="tests-left-out-mark" />
            <span data-testid="tests-left-out-line">
              Not counted here: {countWord(tests.length).toLowerCase()} test {plural(tests.length, "receipt", "receipts")}. {plural(tests.length, "It's", "They're")} on the desk, marked Test.
            </span>
          </p>
        )}
        {firstWaiting && (
          <p className="home-next">
            <Link className="button button--primary" href={`/receipts/${firstWaiting.id}`}>
              Start with the {firstWaiting.work.title[0].toLowerCase() + firstWaiting.work.title.slice(1)}
            </Link>
          </p>
        )}
      </section>

      <div className="home-side">
        <div className="home-tools">
          <Link className="button button--quiet" href="/receipts/new">
            New receipt
          </Link>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              data-view-toggle
              checked={listView}
              onChange={(event) => demo.setView(event.target.checked ? "list" : "rail")}
            />
            <span>
              View as list <span className="toggle-state" aria-hidden>{listView ? "on" : "off"}</span>
            </span>
          </label>
          {names.length > 0 && preset && (
            <label className="toggle">
              <input type="checkbox" role="switch" data-mine-toggle checked={state.mine} onChange={(event) => demo.setMine(event.target.checked)} />
              <span>
                Only what&apos;s waiting on me <span className="toggle-state" aria-hidden>{state.mine ? "on" : "off"}</span>
              </span>
            </label>
          )}
        </div>
        {state.mine && names.length > 0 && preset && (
          <div className="home-mine">
            <Mascot pose="pose-reviewing" size="sm" />
            <div className="field-group field-group--small">
              <label htmlFor="mine-who">Who you are</label>
              <select id="mine-who" className="input" value={me} onChange={(event) => demo.setWho(event.target.value)}>
                {!me && <option value="">Choose your name</option>}
                {names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <p className="field-note" data-testid="mine-line" aria-live="polite">
              {found && me ? `${waitingWords(found, me)} ` : "Choose your name to see what's waiting on you. "}
              This is the name picked on this computer, not a login.
            </p>
          </div>
        )}
        {listView ? (
          <Roll verdict={side} open={open} total={shownWeek.length} companyName={companyName} week={weekRange} alerts={alerts} />
        ) : (
          <HomeRail
            open={open}
            stamped={side.stamped}
            pulled={side.pulled}
            dropped={side.dropped}
            total={shownWeek.length}
            companyName={companyName}
            week={weekRange}
            justStamped={justStamped}
            onFlown={() => demo.clearStamped()}
            alerts={alerts}
            sound={state.sound}
          />
        )}
      </div>
    </div>
  );
}
