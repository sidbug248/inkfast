"use client";

import { isNetworkPath } from "@/lib/local-path";
import { Mascot } from "./Mascot";
import { toast } from "@/lib/toast";
import { verifyPath } from "@/lib/verify-link";
import { isTest } from "@/lib/policies";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setNavMark } from "@/lib/nav-mark";
import { demo, useDemo } from "@/lib/demo-store";
import { deskPost } from "@/lib/desk-api";
import { dateOnly, dateTime, ownerLine, sentences } from "@/lib/format";
import type { Alert } from "@/lib/alerts";
import { COST_PARTS, costOf } from "@/lib/costs";
import { blockers, blockersOf, signingProblem } from "@/lib/policy";
import { playStampSound, prepareAudio, tap } from "@/lib/stamp-feedback";
import { isFinished, isGap, isStep, nextStepDone, withdrawnAfterSigning, type FieldKey, type Finished, type NextStep, type PlainEntry, type Preset, type Receipt as ReceiptType } from "@/lib/types";
import { usePrintOnce } from "@/lib/use-print-once";
import { ApproveForm, type StampExtra } from "./ApproveForm";
import { ExceptionRenew } from "./ExceptionRenew";
import { NextStepMark } from "./NextStepMark";
import { dayAfter, EXCEPTION_MAX_DAYS, exceptionable, exceptionsOf } from "@/lib/outcome";
import { CopyLink } from "./CopyLink";
import { AlertShape, StatusMark } from "./Marks";
import { Receipt } from "./Receipt";
import { AddLater, WithdrawForm, type Later } from "./SigningExtras";
import { TravelPanel } from "./TravelPanel";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Time from pressing Approve to the seal hitting the paper. Matches the seal-press animation. */
const IMPACT_SECONDS = 0.3;

type Props = {
  receipt: ReceiptType;
  companyName: string;
  preset: Preset;
  people: { name: string; can_sign: boolean }[];
  justSaved?: boolean;
  /** Where the verify-only door is, when Inkfast was started with --share. */
  shareUrl?: string;
  alerts?: Alert[];
  viewer?: { name: string; role: string; short: string };
  suggestion?: NextStep;
  waiting: { id: string; title: string }[];
  plain?: PlainEntry;
  plainLabels: Record<FieldKey, string>;
  /** For a receipt rebuilt from a real pilot: who brought the pilot in, when, and the log it came from. */
  /** Receipts that say they replace this one. Worked out on read: nothing on this receipt holds it. */
  replacedBy?: { id: string; title: string; signed: boolean }[];
  rescue?: { id: string; name: string; by: string; at: string; log?: string; aside?: { reason: string; by: string; at: string }; replaced?: { at: string; by: string } };
  /** Everything the desk's log holds about this receipt, oldest first, as plain sentences. */
  history?: { seq: number; at: string; day: string; time: string; text: string }[];
  /** Larkmoor, the made-up sample. Its links are made up too, so it never offers to fetch them. */
  sample?: boolean;
  /** Where a verify link on a stamped PDF or an email points, and whether people on the network can reach it. */
  verifyBase?: string;
  shared?: boolean;
  /** Today on the desk, as YYYY-MM-DD. */
  today: string;
};

const shortDay = (day: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** The short history at the bottom of a receipt. Read from the log, so it only ever grows. */
function ReceiptHistory({ history }: { history: NonNullable<Props["history"]> }) {
  if (!history.length) return null;
  return (
    <section className="paper receipt-history no-print" aria-labelledby="receipt-history-title" data-testid="receipt-history">
      <h2 id="receipt-history-title" className="paper-title">
        What happened to this receipt
      </h2>
      <ol className="history-list">
        {history.map((line) => (
          <li key={line.seq}>
            <time className="history-time figure" dateTime={line.at}>
              {shortDay(line.day)}, {line.time}
            </time>
            <span className="history-text">{line.text}</span>
          </li>
        ))}
      </ol>
      <p className="field-note">
        <Link href="/history">See everything that happened on the desk</Link>
      </p>
    </section>
  );
}

/** What took a withdrawn receipt's place. The link lives on the new receipt, so the withdrawn one is never changed. */
function ReplacedBy({ replacedBy }: { replacedBy: { id: string; title: string; signed: boolean }[] }) {
  if (!replacedBy.length) return null;
  return (
    <div className="rail-next" data-testid="replaced-by">
      <p className="rail-label">Replaced by</p>
      {replacedBy.map((next) => (
        <p key={next.id}>
          <Link href={`/receipts/${next.id}`}>{next.title}</Link>
          <span className="field-note block">{next.signed ? "Signed. The old verify page still says No, and now links to it." : "Not signed yet, so the old verify page doesn't link to it yet."}</span>
        </p>
      ))}
    </div>
  );
}

export function ReceiptScreen({ receipt: base, companyName, preset, people, justSaved, shareUrl, alerts = [], viewer: signer, suggestion, waiting, plain: plainEntry, plainLabels, rescue, replacedBy = [], history = [], sample = false, verifyBase = "http://localhost:3000", shared = false, today }: Props) {
  const state = useDemo();
  const router = useRouter();
  // What the server sent back when this was stamped, until the page's own data catches up.
  const [signed, setSigned] = useState<ReceiptType | null>(null);
  const receipt = signed ?? base;
  const submitting = useRef(false);
  const [landing, setLanding] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [justPulled, setJustPulled] = useState(false);
  const [later, setLater] = useState<Later | null>(null);
  const [travel, setTravel] = useState(false);
  const [addedNote, setAddedNote] = useState("");
  const lastAction = useRef("update");
  const focusNext = useRef<string | null>(null);
  const stampRow = useRef<HTMLDivElement>(null);
  const afterHeading = useRef<HTMLHeadingElement>(null);
  const { printing, onPrinted } = usePrintOnce(receipt.id, state.sound);

  // A go or no-go sits under Pilot rescue in the menu, however this page was reached.
  const isDecision = !!receipt.work.decides;
  useLayoutEffect(() => {
    setNavMark({ path: `/receipts/${receipt.id}`, rescue: isDecision });
    return () => setNavMark(null);
  }, [receipt.id, isDecision]);

  const stops = blockers(receipt, preset);
  // On the desk, plain language is on until someone turns it off.
  const plainOn = state.plain ?? true;
  const plain = plainOn ? plainEntry : undefined;
  const nextWaiting = waiting[0];
  const isRebuilt = receipt.provenance === "rebuilt";
  const pulled = withdrawnAfterSigning(receipt);

  const signers = people.filter((person) => signingProblem(receipt, person.name, people, preset) === null).map((person) => person.name);
  // Approved exceptions on signed work, each holding until its last day.
  const exceptions = exceptionsOf(receipt, today);
  // On open work: the checks that are Fail or Unknown, which a signer may approve as exceptions.
  const choices = isGap(receipt.risk_tier) || receipt.work.decides ? [] : exceptionable(receipt.checks);
  const networkFiles = isGap(receipt.sources) ? [] : receipt.sources.flatMap((source) => (source.local && isNetworkPath(source.local.path) ? [{ title: source.title, path: source.local.path }] : []));
  const exceptionDays = { min: dayAfter(today), max: dayAfter(today, EXCEPTION_MAX_DAYS) };
  const mustExcept = choices.filter((choice) => choice.blocking);
  // Work that needs a fix only because of its checks can be signed with those checks approved as exceptions.
  const canExcept =
    receipt.status === "needs_fix" && !isRebuilt && mustExcept.length > 0 && signers.length > 0 && !isGap(receipt.risk_tier) &&
    blockersOf(receipt.checks, receipt.sources, receipt.risk_tier.level, preset, new Set(mustExcept.map((choice) => choice.name))).length === 0;
  const [excepting, setExcepting] = useState(false);
  const exceptOpener = useRef<HTMLButtonElement>(null);
  const wasExcepting = useRef(false);
  useEffect(() => {
    if (!excepting && wasExcepting.current) exceptOpener.current?.focus();
    wasExcepting.current = excepting;
  }, [excepting]);
  const isOpen = !isRebuilt && (receipt.status === "waiting" || receipt.status === "needs_fix" || receipt.status === "recorded");
  const added = (field: "outcome" | "cost") => (receipt.addenda ?? []).some((addendum) => addendum.field === field);
  // The rail asks one thing at a time. These wait behind quiet buttons until someone wants one, and focus comes back after.
  // The buttons leave the page while a form is open, so focus waits for the render that brings them back.
  const focusAction = (action: string) => {
    focusNext.current = action;
  };
  const opens = (action: string, open: () => void) => () => {
    lastAction.current = action;
    setAddedNote("");
    open();
  };
  const closes = () => {
    setLater(null);
    setWithdrawing(false);
    focusAction(lastAction.current);
  };
  const askOutcome = receipt.status === "stamped" && (receipt.outcome === null || isGap(receipt.outcome)) && !added("outcome");
  const knownCost = costOf(receipt);
  const blankParts = COST_PARTS.filter((part) => knownCost?.[part] === undefined);
  const askCost = receipt.status === "stamped" && blankParts.length > 0;

  const approve = async (next: NextStep | Finished, approver: string, extra: StampExtra): Promise<Record<string, string> | null> => {
    if (submitting.current) return null;
    submitting.current = true;
    // Asked for during the press, because browsers only allow audio that starts from a person's action.
    const audio = state.sound ? prepareAudio() : null;
    const reply = await deskPost<{ receipt: ReceiptType }>(`/api/desk/receipts/${base.id}/stamp`, {
      approver,
      next,
      ...(extra.exceptions.length ? { exceptions: extra.exceptions } : {}),
      ...(extra.networkFiles !== undefined ? { network_files: extra.networkFiles } : {}),
    });
    submitting.current = false;
    // Nothing is shown as signed until the server has signed it. If it refused, no seal lands.
    if (!reply.ok) {
      void audio?.close();
      return { ...reply.fields, form: reply.error };
    }
    const stamped = reply.data.receipt;
    const signed_ = stamped.approved_by as { name: string; at: string };
    const step = stamped.next;

    // The stamp never blocks. The paper scrolls to meet the seal while it falls, the state changes
    // now, and focus moves now. The 900ms of motion plays over the top of a result that is already true.
    const reduce = prefersReducedMotion();
    const row = stampRow.current;
    if (row) {
      const box = row.getBoundingClientRect();
      const inView = box.top >= 0 && box.bottom <= window.innerHeight;
      if (!inView) row.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    }

    setLanding(true);
    setSigned(stamped);
    demo.noteStamped(stamped.id);
    router.refresh();
    if (audio) playStampSound(audio, reduce ? 0 : IMPACT_SECONDS);
    if (state.haptics) window.setTimeout(tap, reduce ? 0 : IMPACT_SECONDS * 1000);

    const nextWords = isStep(step) ? `Next: ${step.action}${/[.!?]$/.test(step.action) ? "" : "."} ${step.owner} owns this, ${step.by ? `due ${dateOnly(step.by)}` : "with no date set"}.` : "This work is finished. Nothing happens next.";
    setAnnouncement(`Stamped. Approved by ${signed_.name} on ${dateTime(signed_.at)}. ${nextWords}`);
    toast(`Stamped by ${signed_.name}`);
    return null;
  };

  // Focus follows the result the moment it exists.
  useEffect(() => {
    if (landing) afterHeading.current?.focus({ preventScroll: true });
  }, [landing]);

  useEffect(() => {
    if (!focusNext.current || later || withdrawing) return;
    document.querySelector<HTMLElement>(`[data-rail-action="${focusNext.current}"]`)?.focus();
    focusNext.current = null;
  });

  // Withdrawing signed work plays no motion. Focus moves to the result, and the status line says it quietly.
  useEffect(() => {
    if (pulled && justPulled) afterHeading.current?.focus();
  }, [pulled, justPulled]);

  // The page has caught up with the stamp, so its own data is what shows from here.
  useEffect(() => {
    if (base.status === "stamped") setSigned(null);
  }, [base.status]);

  // A reset takes the stamp away, so the moment has to be able to play again, and the old message must go.
  useEffect(() => {
    if (receipt.status !== "stamped") {
      setLanding(false);
      setAnnouncement("");
    }
  }, [receipt.status]);

  const labels = plainOn ? plainLabels : undefined;
  // Carries the fingerprint and the chain as it is now, so whoever gets this link can tell if the receipt is later
  // rewritten, or if something added after signing, like a withdrawal, is taken away.
  const verifyLink = verifyPath(receipt);

  return (
    <>
      <div className="receipt-bar no-print">
        <Link href={isRebuilt ? (rescue ? `/rescue/${rescue.id}` : "/rescue") : receipt.work.decides ? `/rescue/${receipt.work.decides}` : "/"}>{isRebuilt || receipt.work.decides ? "Back to the rescue report" : "Back to this week"}</Link>
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            data-plain-toggle
            checked={plainOn}
            onChange={(event) => demo.setPref("plain", event.target.checked)}
          />
          <span>
            Plain language <span className="toggle-state" aria-hidden>{plainOn ? "on" : "off"}</span>
          </span>
        </label>
      </div>

      <div className={`receipt-layout${landing ? " desk--knock" : ""}`}>
        <Receipt
          receipt={receipt}
          companyName={companyName}
          view="owner"
          plain={plain}
          plainLabels={labels}
          landing={landing}
          printing={printing}
          onPrinted={onPrinted}
          stampRowRef={stampRow}
          linkChecks={!sample}
          attach={isOpen ? people.map((person) => person.name) : undefined}
          today={today}
        />

        <aside className="rail no-print" aria-label="What to do with this receipt">
          <p role="status" className="sr-only" data-testid="announcer">
            {announcement}
          </p>
          {justSaved && isOpen && (
            <p role="status" className="field-main" data-testid="saved-note">
              {receipt.status === "needs_fix" ? "Saved. It hangs on the rail until the fix is in." : receipt.status === "recorded" ? "Saved and recorded." : "Saved. It hangs on the rail, waiting for a stamp."}
            </p>
          )}

          {alerts
            .filter((alert) => alert.kind === "stall")
            .map((alert) => (
              <p className="gap-note alert-line" key={alert.kind}>
                <AlertShape />
                <span>{alert.note}</span>
              </p>
            ))}

          {receipt.status === "waiting" && !isGap(receipt.risk_tier) && (
            <>
              <h2 className="rail-title">
                <StatusMark status="waiting" label={signers.length === 0 && receipt.work.decides ? "Waiting for a second person" : "This needs your stamp"} />
              </h2>
              <p>{preset.tiers[receipt.risk_tier.level].rule}</p>
              {signers.length > 0 ? (
                <ApproveForm
                  suggestion={suggestion}
                  people={people}
                  signers={signers}
                  preferred={signer?.name}
                  windDown={receipt.work.decides && receipt.work.decision === "no_go" ? { pilot: receipt.work.title.replace(/^Go or no-go: /, "") } : undefined}
                  exceptionDays={exceptionDays}
                  exceptionable={choices}
                  networkFiles={networkFiles}
                  test={isTest(receipt)}
                  onApprove={approve}
                />
              ) : receipt.work.decides && people.length === 1 ? (
                // One person can't write a decision and sign it too. There's no button for that, and the server refuses it.
                <div data-testid="needs-second-approver">
                  <p className="field-main">You&apos;re the only person on this desk, so this waits for a second person.</p>
                  <p>
                    A go or no-go always needs someone other than the person who wrote it to sign it. There&apos;s no way to sign it alone. It waits here, saved. Add a second person in Setup as a named approver, and they can sign it.
                  </p>
                  <p>
                    <Link className="button" href={`/setup?back=${receipt.id}#people-title`}>
                      Add a second person in Setup
                    </Link>
                  </p>
                </div>
              ) : receipt.work.decides ? (
                <div data-testid="needs-second-approver">
                  <p className="field-main">Nobody else on this desk can sign this yet.</p>
                  <p>
                    A go or no-go needs a named approver other than {receipt.work.made_by?.name ?? "the person who wrote it"}, who wrote it. Add a second named approver in Setup. This decision waits here, saved, and they can sign it as soon as they&apos;re added.
                  </p>
                  <p>
                    <Link className="button" href={`/setup?back=${receipt.id}#people-title`}>
                      Add a named approver in Setup
                    </Link>
                  </p>
                </div>
              ) : (
                <p className="field-main">
                  Nobody on your list can sign this yet. <Link href="/setup">Add a named approver in Setup</Link>.
                </p>
              )}
            </>
          )}

          {receipt.status === "recorded" && !isGap(receipt.risk_tier) && (
            <>
              <h2 className="rail-title">
                <StatusMark status="recorded" />
              </h2>
              <p>{preset.tiers[receipt.risk_tier.level].rule}</p>
            </>
          )}

          {receipt.status === "stamped" && !pulled && (
            <>
              <Mascot pose="pose-approved" size="sm" />
              <h2 className="rail-title" tabIndex={-1} ref={afterHeading}>
                <StatusMark status="stamped" label={!isGap(receipt.approved_by) && receipt.approved_by ? `${isTest(receipt) ? "Signed as a test by" : "Stamped by"} ${receipt.approved_by.name}` : "Stamped"} />
              </h2>
              {!isGap(receipt.approved_by) && receipt.approved_by && receipt.approved_by.name === receipt.work.made_by?.name && !isGap(receipt.risk_tier) && (
                <p className="field-note" data-testid="self-signed">
                  {receipt.approved_by.name} made this and signed it. The policy allows that for {receipt.risk_tier.level}-risk work, so nobody else had to sign.
                </p>
              )}
              {alerts.some((alert) => alert.kind === "moved") && !isGap(receipt.approved_by) && receipt.approved_by && (
                <div className="rail-next" data-testid="moved-next">
                  <p className="rail-label">A source changed after signing</p>
                  <p>
                    The work rests on a source that&apos;s different now. {receipt.approved_by.name} signed it, so {receipt.approved_by.name} decides whether it still stands. If it doesn&apos;t, withdraw it and make its replacement.
                  </p>
                </div>
              )}
              {!pulled &&
                exceptions.map((exception, at) => {
                  const what = `\u201c${exception.check}\u201d`;
                  const What = what;
                  return (
                    <div className="rail-next" data-testid="exception-rail" key={exception.check}>
                      <p className="rail-label">
                        {exception.current ? "An approved exception" : "An approved exception ran out"}
                        {` on ${what}`}
                      </p>
                      <p>
                        {exception.current
                          ? `It holds until ${dateOnly(exception.until!)}. After that day, ${what} counts as a fail until someone renews it.`
                          : exception.until
                            ? `It held until ${dateOnly(exception.until)}. ${What} counts as a fail now, here and on the verify page, until someone who could sign this renews it.`
                            : `It was signed before exceptions had a last day, so ${what} counts as a fail, here and on the verify page, until someone who could sign this renews it with one.`}
                      </p>
                      <ExceptionRenew
                        id={receipt.id}
                        check={exception.check}
                        name={exceptions.length > 1 ? exception.check : undefined}
                        at={at}
                        renewers={signers}
                        min={dayAfter(exception.current && exception.until ? exception.until : today)}
                        max={dayAfter(today, EXCEPTION_MAX_DAYS)}
                        until={exception.until}
                        lapsed={!exception.current}
                      />
                    </div>
                  );
                })}
              {alerts
                .filter((alert) => alert.kind === "thin")
                .map((alert) => (
                  <p className="gap-note alert-line" key={alert.kind} data-testid="thin-note">
                    <AlertShape />
                    <span>{alert.note}. Its verify page says so too.</span>
                  </p>
                ))}
              {isFinished(receipt.next) ? (
                <div className="rail-next">
                  <p className="rail-label">What happens next</p>
                  <p className="field-main">Nothing. This work is finished.</p>
                </div>
              ) : (
                isStep(receipt.next) && (
                  <div className="rail-next">
                    <p className="rail-label">What happens next</p>
                    <p className="field-main">{receipt.next.action}</p>
                    <p>{ownerLine(receipt.next)}</p>
                    <NextStepMark id={receipt.id} done={nextStepDone(receipt)} people={people.map((person) => person.name)} owner={receipt.next.owner} />
                  </div>
                )
              )}
              <div className="rail-actions">
                <Link className="button" href={verifyLink}>
                  Open the verify page
                </Link>
                <CopyLink path={verifyLink} base={shareUrl} />
                <p className="field-note" data-testid="share-note">
                  {shareUrl ? "This link is open for anyone on your network." : "This link opens on this computer. To share it with people on your network, turn on sharing in Setup."}
                </p>
                {nextWaiting ? (
                  <Link className="button button--primary" href={`/receipts/${nextWaiting.id}`}>
                    Next: {nextWaiting.title}
                  </Link>
                ) : receipt.work.decides ? (
                  <Link className="button button--primary" href={`/rescue/${receipt.work.decides}`}>
                    See the rescue report
                  </Link>
                ) : (
                  <Link className="button button--primary" href="/">
                    Back to this week
                  </Link>
                )}
              </div>
              <p role="status" className="field-note" data-testid="added-note">
                {addedNote}
              </p>
              {travel && !isTest(receipt) && !isGap(receipt.approved_by) && receipt.approved_by && receipt.stamp && (
                <TravelPanel
                  id={receipt.id}
                  title={receipt.work.title}
                  signer={receipt.approved_by.name}
                  signedOn={dateOnly(receipt.approved_by.at)}
                  link={`${verifyBase}${verifyPath(receipt)}`}
                  shared={shared}
                  companyName={companyName}
                />
              )}
              {later ? (
                <AddLater
                  id={receipt.id}
                  kind={later}
                  people={people}
                  blankParts={blankParts}
                  onCancel={closes}
                  onDone={(by) => {
                    setLater(null);
                    setAddedNote(`Added later, by ${by}. What was signed hasn't changed, and the recheck still passes.`);
                    focusAction("update");
                  }}
                />
              ) : withdrawing ? (
                <WithdrawForm
                  id={receipt.id}
                  people={people}
                  signed
                  onCancel={closes}
                  onDone={() => {
                    setWithdrawing(false);
                    setJustPulled(true);
                    setAnnouncement("Withdrawn. Every link to this receipt now says No. What was signed stays on record.");
                  }}
                />
              ) : (
                <div className="action-row rail-split">
                  {askOutcome && (
                    <button type="button" className="text-button" data-rail-action="outcome" onClick={opens("outcome", () => setLater("outcome"))}>
                      Say how it turned out
                    </button>
                  )}
                  <button type="button" className="text-button" data-rail-action="update" onClick={opens("update", () => setLater("update"))}>
                    Add an update
                  </button>
                  {!isTest(receipt) && (
                    <button type="button" className="text-button" aria-expanded={travel} onClick={() => setTravel((open) => !open)}>
                      {travel ? "Hide the PDF and email stamp" : "Stamp it onto a PDF or an email"}
                    </button>
                  )}
                  {askCost && !receipt.work.decides && (
                    <button type="button" className="text-button" data-rail-action="cost" onClick={opens("cost", () => setLater("cost"))}>
                      Add to the cost
                    </button>
                  )}
                  <button type="button" className="text-button" data-rail-action="withdraw" onClick={opens("withdraw", () => setWithdrawing(true))}>
                    Withdraw it
                  </button>
                </div>
              )}
            </>
          )}

          {pulled && receipt.withdrawn && (
            <>
              <h2 className="rail-title" tabIndex={-1} ref={afterHeading}>
                <StatusMark status="withdrawn" label="Withdrawn after signing" />
              </h2>
              <p>{sentences(`${receipt.withdrawn.by} withdrew this on ${dateOnly(receipt.withdrawn.at)}`, `Their reason: ${receipt.withdrawn.reason}`)}</p>
              {receipt.approved_by && !isGap(receipt.approved_by) && (
                <p>
                  {receipt.approved_by.name} signed it on {dateOnly(receipt.approved_by.at)}. That stays on record.
                </p>
              )}
              <div className="rail-next">
                <p className="rail-label">What happens next</p>
                <p className="field-main">Tell {receipt.work.delivered_to ?? "whoever has the link"}.</p>
                <p>{receipt.withdrawn.by} owns that. The verify link already says No.</p>
              </div>
              <ReplacedBy replacedBy={replacedBy} />
              <div className="rail-actions">
                <Link className="button" href={verifyLink}>
                  Open the verify page
                </Link>
                {replacedBy.length === 0 && (
                  <Link className="button button--primary" href={`/receipts/new?replaces=${receipt.id}`}>
                    Make its replacement
                  </Link>
                )}
              </div>
            </>
          )}

          {receipt.status === "withdrawn" && receipt.withdrawn && (
            <>
              <h2 className="rail-title">
                <StatusMark status="withdrawn" />
              </h2>
              <p>
                {receipt.withdrawn.by} withdrew this on {dateOnly(receipt.withdrawn.at)}. Their reason: {receipt.withdrawn.reason}
              </p>
              <ReplacedBy replacedBy={replacedBy} />
              {replacedBy.length === 0 && (
                <p className="rail-actions">
                  <Link className="button button--primary" href={`/receipts/new?replaces=${receipt.id}`}>
                    Make its replacement
                  </Link>
                </p>
              )}
            </>
          )}

          {receipt.status === "needs_fix" && !isRebuilt && (
            <>
              <h2 className="rail-title">
                <StatusMark status="needs_fix" label="This can't be stamped yet" />
              </h2>
              <ul className="rail-stops">
                {stops.map((stop) => (
                  <li key={stop}>{stop}</li>
                ))}
              </ul>
              {canExcept && !excepting && (
                <div className="rail-next" data-testid="except-offer">
                  <p>
                    If {mustExcept.length === 1 ? "this check stays as it is" : "these checks stay as they are"}, someone who can sign this can still approve it, with {mustExcept.length === 1 ? "the check" : "each check"} approved as an exception: a reason and a last day, sealed with the signature.
                  </p>
                  <p>
                    <button type="button" className="text-button" ref={exceptOpener} onClick={() => setExcepting(true)}>
                      Sign it with an exception
                    </button>
                  </p>
                </div>
              )}
              {canExcept && excepting && (
                <ApproveForm suggestion={suggestion} people={people} signers={signers} preferred={signer?.name} exceptionDays={exceptionDays} exceptionable={choices} networkFiles={networkFiles} test={isTest(receipt)} onApprove={approve} onCancel={() => setExcepting(false)} />
              )}
              {isStep(receipt.next) && (
                <div className="rail-next">
                  <p className="rail-label">What happens next</p>
                  <p className="field-main">{receipt.next.action}</p>
                  <p>{ownerLine(receipt.next)}</p>
                </div>
              )}
              <p className="muted">{receipt.work.delivered_to ? `This has already gone to ${receipt.work.delivered_to}.` : "Nothing has left the building."}</p>
            </>
          )}

          {isOpen && (
            <>
              <div className="action-row">
                {!receipt.work.decides && (
                  <Link className="text-button" href={`/receipts/${receipt.id}/edit`}>
                    Change this receipt
                  </Link>
                )}
                {!withdrawing && (
                  <button type="button" className="text-button" onClick={() => setWithdrawing(true)}>
                    Withdraw it
                  </button>
                )}
              </div>
              {withdrawing && <WithdrawForm id={receipt.id} people={people} onCancel={() => setWithdrawing(false)} />}
            </>
          )}

          {isRebuilt && (
            <>
              <h2 className="rail-title">
                <StatusMark status="needs_fix" label="Rebuilt, with gaps" />
              </h2>
              {rescue ? (
                <p>
                  Inkfast rebuilt this from the pilot log {rescue.by} brought in on {dateOnly(rescue.at)}. Each part says where it came from. Blanks stay missing, and nothing here is signed.
                </p>
              ) : (
                <p>Inkfast rebuilt this from what the pilot left behind. Anything it couldn&apos;t find is marked missing, not guessed.</p>
              )}
              {rescue?.replaced && (
                <p data-testid="rescue-replaced">
                  This receipt is from an earlier time the {rescue.name} pilot was brought in. {rescue.replaced.by} brought it in again on {dateOnly(rescue.replaced.at)}, and the report now uses the receipts rebuilt then. This one is kept as it was.
                </p>
              )}
              {rescue?.aside && (
                <p data-testid="rescue-aside">
                  The rescue of {rescue.name} was set aside by {rescue.aside.by} on {dateOnly(rescue.aside.at)}. Their reason: {rescue.aside.reason}
                  {/[.!?]$/.test(rescue.aside.reason) ? "" : "."} Nothing was deleted, so this receipt is still here, and so is the report.
                </p>
              )}
              <p className="rail-actions">
                {!rescue?.aside && (
                  <Link className="button" href={rescue ? `/rescue/${rescue.id}#plan-title` : "/rescue#plan-title"}>
                    See the four-week plan
                  </Link>
                )}
                {rescue?.log && (
                  <a className="text-button" href={`/api/desk/files/${rescue.log}`} download>
                    Download the pilot log as it was brought in
                  </a>
                )}
              </p>
            </>
          )}
        </aside>
      </div>
      <ReceiptHistory history={history} />
    </>
  );
}
