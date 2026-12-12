"use client";

import Link from "next/link";
import { Mascot } from "./Mascot";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useDemo } from "@/lib/demo-store";
import { useWho } from "@/lib/use-who";
import { deskPost } from "@/lib/desk-api";
import { dateOnly } from "@/lib/format";
import { FILE_GROUPS } from "@/lib/rescue-import";
import { dollars, shortDate, type Report } from "@/lib/rescue-plan";
import { playRustleSound, prepareAudio } from "@/lib/stamp-feedback";
import { isGap, isStep, type Preset, type Receipt, type RescueRecord } from "@/lib/types";
import { AlertShape, CheckedShape, GapShape } from "./Marks";
import { TemplateButton } from "./RescueImport";
import { SetAside, type AsideRescue } from "./SetAside";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const SMOOTH_MS = 950;

const GAP_FIELDS: { word: string; missing: (r: Receipt) => boolean }[] = [
  { word: "tools", missing: (r) => isGap(r.made_with) },
  { word: "sources", missing: (r) => isGap(r.sources) },
  { word: "checks", missing: (r) => isGap(r.checks) || (Array.isArray(r.checks) && r.checks.length === 0) },
  { word: "approver", missing: (r) => r.approved_by === null || isGap(r.approved_by) },
  { word: "cost", missing: (r) => isGap(r.cost) || r.cost.total_usd === undefined },
  { word: "outcome", missing: (r) => r.outcome === null || isGap(r.outcome) },
  { word: "next step", missing: (r) => !isStep(r.next) },
];

const weekDates = (from: string, to: string) => `${shortDate(from)} to ${shortDate(to)}`;
const groupWord = (id: string) => FILE_GROUPS.find((group) => group.id === id)?.one ?? "file";
const sizeWords = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const fingerprintShort = (sha: string) => `${sha.slice(0, 4)} ${sha.slice(4, 8)}`;

type Earlier = { at: string; by: string; receipts: { id: string; title: string }[] };
type Props = { rescue: RescueRecord; receipts: Receipt[]; report: Report; people: string[]; approvers?: string[]; policy: Preset; aside?: AsideRescue[]; earlier?: Earlier[] };

export function RescueReport({ rescue, receipts, report, people, approvers = [], policy, aside: others = [], earlier = [] }: Props) {
  const router = useRouter();
  const sound = useDemo().sound;
  const { facts, breaks, weeks, next } = report;
  const started = report.started;
  // Set aside: the report still opens, as it was, and nothing on it can be pressed.
  const aside = rescue.set_aside;
  // A signed go or no-go closes the rescue: the report shows the decision and stops offering changes.
  const decision = report.decision;
  const frozen = !!aside || !!decision;
  const [smoothing, setSmoothing] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [startedBy, setStartedBy] = useWho(people, rescue.pilot.lead);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [asideOpen, setAsideOpen] = useState(false);
  const [why, setWhy] = useState("");
  const [asideBy, setAsideBy] = useWho(people, rescue.pilot.lead);
  const [asideErrors, setAsideErrors] = useState<Record<string, string>>({});
  const smoothAnim = useRef<SVGAnimateElement>(null);
  const displace = useRef<SVGFEDisplacementMapElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const asideBox = useRef<HTMLTextAreaElement>(null);
  const titleOf = (id?: string) => receipts.find((r) => r.id === id)?.work.title;

  const start = async () => {
    const audio = sound ? prepareAudio() : null;
    const reply = await deskPost(`/api/desk/rescues/${rescue.id}/start`, { by: startedBy });
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    setError("");
    const said = `Rescue started. ${rescue.pilot.lead} owns it, and week 1 runs ${weekDates(weeks[0].from, weeks[0].to)}.`;
    const finish = () => {
      setMessage(said);
      router.refresh();
      window.setTimeout(() => result.current?.focus({ preventScroll: true }), 0);
    };
    setFresh(true);
    if (prefersReducedMotion()) return finish();
    setSmoothing(true);
    try {
      smoothAnim.current?.beginElement();
    } catch {
      displace.current?.setAttribute("scale", "0");
    }
    if (audio) playRustleSound(audio);
    window.setTimeout(() => {
      setSmoothing(false);
      finish();
    }, SMOOTH_MS);
  };

  const changeOwner = async (week: number, owner: string) => {
    const reply = await deskPost(`/api/desk/rescues/${rescue.id}/owner`, { week, owner });
    if (!reply.ok) setError(reply.error);
    else {
      setError("");
      setMessage(`Week ${week} now belongs to ${owner}.`);
      router.refresh();
    }
  };

  const setAside = async (event: React.FormEvent) => {
    event.preventDefault();
    const reply = await deskPost(`/api/desk/rescues/${rescue.id}/aside`, { reason: why, by: asideBy });
    if (!reply.ok) {
      setAsideErrors({ ...reply.fields, form: reply.error });
      asideBox.current?.focus();
      return;
    }
    // The next screen says it worked. With one pilot left, that screen is the other pilot's report.
    router.push(`/rescue?aside=${rescue.id}`);
    router.refresh();
  };

  const isSmooth = started || message !== "";
  const paperState = isSmooth && !smoothing ? " paper--rescued" : smoothing ? " paper--smoothing" : " paper--crumpled";
  const showPatches = started && !smoothing;
  const filesByGroup: Record<string, number> = {};
  for (const file of rescue.files) filesByGroup[file.group] = (filesByGroup[file.group] ?? 0) + 1;
  const broughtIn = [
    rescue.log ? `${receipts.length === 1 ? "1 piece" : `${receipts.length} pieces`} of work from the pilot log` : "No pilot log",
    `${rescue.files.length === 1 ? "1 file" : `${rescue.files.length} files`}${rescue.files.length ? `: ${FILE_GROUPS.filter((g) => filesByGroup[g.id]).map((g) => (filesByGroup[g.id] === 1 ? `1 ${g.one}` : `${filesByGroup[g.id]} ${g.many}`)).join(", ")}` : ""}`,
  ].join(", and ");
  const tiedTo = (sha: string) => {
    for (const receipt of receipts) {
      if (!isGap(receipt.sources) && receipt.sources.some((source) => source.file?.sha256 === sha)) return `A source on ${receipt.work.title}.`;
      if (receipt.rebuilt?.files.some((file) => file.sha256 === sha)) return `Named with ${receipt.work.title}.`;
    }
    if (sha === rescue.log?.sha256) return "The pilot log. Kept on this desk.";
    if (sha === rescue.spend?.sha256) return "The spend sheet. Kept on this desk.";
    return "Not tied to any work.";
  };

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
        <p className="question">Can the {rescue.pilot.name} pilot be saved?</p>
        <h1 id="rescue-answer" className="answer answer--long">
          {report.verdict}
        </h1>
        <p className="home-detail rescue-because">{report.because}</p>
        {!decision && <p className="rescue-because field-note">Inkfast can count, date and add up what the pilot left behind. Whether the work was good is the question week 4 answers.</p>}
        {aside ? (
          <div className="rescue-next" data-testid="aside-banner">
            <p className="rail-label">Set aside</p>
            <p className="field-main">
              {aside.by} set this rescue aside on {dateOnly(aside.at)}.
            </p>
            <p>
              Why: {aside.reason}
              {/[.!?]$/.test(aside.reason) ? "" : "."}
            </p>
            <p className="field-note">This report is kept as it was. Nothing on it changes any more, and nothing happens next.</p>
          </div>
        ) : decision ? (
          <div className="rescue-next" data-testid="decision-banner">
            {decision.choice === "no_go" && <Mascot pose="pose-no-ink-no-go" size="sm" />}
            <p className="rail-label">The decision</p>
            <p className="field-main">
              {decision.choice === "go" ? "Go." : decision.choice === "no_go" ? "No-go." : ""} {decision.why}
            </p>
            <p>
              {decision.by} signed it on {dateOnly(decision.at)}. <Link href={`/receipts/${decision.id}`}>See the signed decision</Link>
            </p>
            {decision.next ? (
              <>
                <p className="rail-label">What happens next</p>
                <p className="field-main" data-testid="decision-next">
                  {decision.next.action}
                  {/[.!?]$/.test(decision.next.action) ? "" : "."} {decision.next.owner} owns this{decision.next.by ? `, due ${dateOnly(decision.next.by)}` : ""}.
                </p>
              </>
            ) : (
              <p className="field-main">Nothing happens next. The rescue is closed.</p>
            )}
            <p className="field-note">This report is kept as it stood when the decision was signed. To change the decision, withdraw its receipt and write a replacement.</p>
          </div>
        ) : report.pending ? (
          <div className="rescue-next" data-testid="pending-next">
            <p className="rail-label">What happens next</p>
            {(() => {
              // The writer can't sign their own decision, so they're never offered as its signer.
              const others = approvers.filter((name) => name !== report.pending?.by);
              return people.length === 1 ? (
                <>
                  <p className="field-main">Waiting for a second person. You&apos;re the only person on this desk, so nobody can sign the go or no-go yet.</p>
                  <p>
                    {report.pending.by} wrote it, and it&apos;s saved, waiting. A go or no-go always needs a second person to sign it. <Link href="/setup#people-title">Add a second person in Setup</Link>
                  </p>
                </>
              ) : others.length ? (
                <>
                  <p className="field-main">A named approver signs the go or no-go: {others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} or ${others.at(-1)}`}.</p>
                  <p>
                    {report.pending.by} wrote it, and it&apos;s waiting for a stamp. <Link href={`/receipts/${report.pending.id}`}>Open the go or no-go</Link>
                  </p>
                </>
              ) : (
                <>
                  <p className="field-main">Add a second named approver, so someone other than {report.pending.by} can sign the go or no-go.</p>
                  <p>
                    {report.pending.by} wrote it, and it&apos;s saved, waiting for a stamp. <Link href="/setup#people-title">Add a named approver in Setup</Link>
                  </p>
                </>
              );
            })()}
          </div>
        ) : (
          <div className="rescue-next">
            <p className="rail-label">What happens next</p>
            <p className="field-main">{next.action}</p>
            <p>
              {next.owner} owns this step. Due {dateOnly(next.by)}
              {started ? "." : ", if the rescue starts today."}
            </p>
            {started && !frozen && (
              <p className="rescue-decide" data-testid="decide-early">
                <Link className="button" href={`/rescue/${rescue.id}/decide`}>
                  Write the go or no-go
                </Link>
                <span className="field-note">It&apos;s due in week 4. If the answer is clear sooner, write it now.</span>
              </p>
            )}
          </div>
        )}
        {report.lapsed && (
          <p className="field-note" data-testid="decision-withdrawn">
            {report.lapsed.choice === "go" ? "A go" : report.lapsed.choice === "no_go" ? "A no-go" : "A decision"} was signed on {dateOnly(report.lapsed.signed_at)}, and {report.lapsed.by} withdrew it on {dateOnly(report.lapsed.at)}. Their reason: {report.lapsed.reason}
            {/[.!?]$/.test(report.lapsed.reason) ? "" : "."} So the rescue is open again until a new go or no-go is signed. <Link href={`/receipts/${report.lapsed.id}`}>See the withdrawn decision</Link>
          </p>
        )}
        <div className="rescue-actions">
          {!aside && !started && !smoothing && !message && (
            <>
              <div className="field-group field-group--small">
                <label htmlFor="started-by">Who is starting it?</label>
                <select id="started-by" className="input" value={startedBy} onChange={(e) => setStartedBy(e.target.value)}>
                  {people.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </div>
              <button type="button" className="button button--primary" onClick={() => void start()}>
                Start the rescue
              </button>
            </>
          )}
          <p role="status" className="rescue-result" tabIndex={-1} ref={result} data-testid="rescue-result">
            {message}
          </p>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {started && rescue.started && (
            <p className="field-note">
              Started by {rescue.started.by} on {dateOnly(rescue.started.at)}.
            </p>
          )}
          {frozen ? null : !asideOpen ? (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setAsideOpen(true);
                window.setTimeout(() => asideBox.current?.focus(), 0);
              }}
            >
              Set this rescue aside
            </button>
          ) : (
            <form className="approve-form" onSubmit={setAside} noValidate>
              <div className="field-group">
                <label htmlFor="aside-why">Why set it aside?</label>
                <textarea id="aside-why" ref={asideBox} className="input" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} aria-invalid={asideErrors.reason ? true : undefined} aria-describedby={asideErrors.reason ? "aside-why-error" : undefined} />
                {asideErrors.reason && (
                  <p id="aside-why-error" className="field-error">
                    {asideErrors.reason}
                  </p>
                )}
              </div>
              <div className="field-group">
                <label htmlFor="aside-by">Who is setting it aside?</label>
                <select id="aside-by" className="input" value={asideBy} onChange={(e) => setAsideBy(e.target.value)}>
                  {people.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </div>
              <p className="field-note">Nothing is deleted. It leaves your pilots and is listed under Set aside on Pilot rescue, with your reason. Its report stays readable there, and stops changing.</p>
              <div className="action-row">
                <button type="submit" className="button button--primary">
                  Set it aside
                </button>
                <button type="button" className="text-button" onClick={() => setAsideOpen(false)}>
                  Keep it
                </button>
              </div>
            </form>
          )}
          {aside && (
            <Link className="text-button" href="/rescue">
              Back to Pilot rescue
            </Link>
          )}
          {!frozen && (
            <Link className="text-button" href={`/rescue/new?again=${rescue.id}`}>
              Bring this pilot in again
            </Link>
          )}
          <Link className="text-button" href="/rescue/new">
            Bring in another pilot
          </Link>
        </div>
      </section>

      <div className="rescue-roll">
        <section className={`paper${paperState}`} aria-labelledby="pilot-title" data-testid="pilot">
          <div className="creases" aria-hidden />
          <div className="receipt-head">
            <h2 id="pilot-title">{rescue.pilot.name}</h2>
            {rescue.pilot.purpose && <p>{rescue.pilot.purpose}</p>}
          </div>
          <dl className="fields">
            <div>
              <dt>Started</dt>
              <dd>
                {facts.started ? (
                  <>
                    {dateOnly(facts.started.date)}
                    {rescue.pilot.team ? `, in ${rescue.pilot.team}` : ""}
                    <p className="field-note">{facts.started.how}</p>
                  </>
                ) : (
                  <span className="muted">Nothing brought in gives a date.</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Last touched</dt>
              <dd>
                {facts.last ? (
                  <>
                    <span className="field-main">{dateOnly(facts.last.date)}</span>
                    {facts.days_quiet !== null && facts.days_quiet >= policy.stall_days ? (
                      <p className="gap-note alert-line">
                        <AlertShape />
                        <span>
                          Stalled for {facts.days_quiet} days
                          <span>The {policy.name} policy flags a pilot after {policy.stall_days} days.</span>
                        </span>
                      </p>
                    ) : (
                      <p className="field-note">{facts.last.how}</p>
                    )}
                  </>
                ) : (
                  <span className="muted">Nothing brought in gives a date.</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Spent</dt>
              <dd>
                {facts.spent ? (
                  <>
                    <span className="field-main figure">{dollars(facts.spent.cents)}</span>
                    {facts.over_cents !== null && facts.budget_cents !== null && (
                      <p className="gap-note alert-line">
                        <AlertShape />
                        <span>
                          Over budget
                          <span>
                            {dollars(facts.over_cents)} over its {dollars(facts.budget_cents)} budget.
                          </span>
                        </span>
                      </p>
                    )}
                    <p className="field-note">
                      {facts.spent.how}
                      {rescue.spend && rescue.log ? ` The pilot log accounts for ${dollars(facts.log_total.cents)} of it.` : ""}
                    </p>
                  </>
                ) : (
                  <span className="muted">Not recorded. Nothing brought in says what it spent.</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Brought in</dt>
              <dd>
                {broughtIn}.
                {rescue.again && rescue.again.length > 0 && (
                  <p className="field-note" data-testid="brought-in-again">
                    Brought in again on {dateOnly(rescue.again.at(-1)!.at)} by {rescue.again.at(-1)!.by}. {rescue.again.length === 1 ? "The receipts rebuilt the first time are kept, under Rebuilt before." : `That was time ${rescue.again.length + 1}. The receipts rebuilt each time before are kept, under Rebuilt before.`}
                  </p>
                )}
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
                  {showPatches && (
                    <span className="patch">
                      <span className="sr-only">Fix, </span>
                      {item.patch}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {breaks.length > 0 && (
          <section className="paper" aria-labelledby="breaks-title">
            <div className="title-with-mascot">
              <h2 id="breaks-title" className="paper-title">
                Where it broke
              </h2>
              <Mascot pose="pose-missing-evidence" size="sm" />
            </div>
            {frozen ? (
              <p className="field-note" data-testid="fixed-count">
                {report.fixed} of {breaks.length} {report.fixed === 1 ? "was" : "were"} fixed when the rescue {decision ? "closed with its decision" : "was set aside"}. The rest were still open, and nobody is working on them now.
              </p>
            ) : (
              report.fixed > 0 && (
                <p className="field-note" data-testid="fixed-count">
                  {report.fixed} of {breaks.length} fixed so far.
                </p>
              )
            )}
            <ul>
              {breaks.map((item) => (
                <li key={item.id} className="break-point">
                  <h3 className="gap-title">
                    <GapShape />
                    {item.gap}
                  </h3>
                  <p>{item.what_happened}</p>
                  {item.fixed ? (
                    <p className="break-fixed" data-testid={`fixed-${item.id}`}>
                      <CheckedShape checked />
                      <span className="field-main">{item.fixed}</span>
                    </p>
                  ) : (
                    <>
                      <p>
                        <span className="field-main">The fix:</span> {item.fix}
                      </p>
                      {!frozen && (
                        <p data-testid={`where-${item.id}`}>
                          <span className="field-main">Where:</span> {item.where}
                        </p>
                      )}
                      {!frozen && item.id === "no_record" && (
                        <p className="rail-actions">
                          <TemplateButton className="button button--quiet" />
                        </p>
                      )}
                    </>
                  )}
                  {item.receipt && titleOf(item.receipt) && (
                    <p className="field-note">
                      <Link href={`/receipts/${item.receipt}`}>See the receipt for this break, {titleOf(item.receipt)}</Link>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="paper" aria-labelledby="plan-title">
          <h2 id="plan-title" className="paper-title">
            Four weeks to a go or no-go
          </h2>
          {!started && !frozen && (
            <p className="field-note" data-testid="plan-draft">
              Draft. The dates are set when someone starts the rescue. Started today, week 1 would run {weekDates(weeks[0].from, weeks[0].to)}.
            </p>
          )}
          {!frozen && (
          <ul className="field-note plan-rules" data-testid="plan-note">
            <li>This is a plan to follow. Inkfast doesn&apos;t tick weeks off: it marks a break fixed only when it can see that for itself.</li>
            <li>Rebuilt receipts can&apos;t be changed. Anything wrong or missing in what was brought in is mended in your pilot log, in your spreadsheet.</li>
            <li>
              Then <Link href={`/rescue/new?again=${rescue.id}`}>bring this pilot in again</Link>. The rescue keeps its start date and its week owners, a break that&apos;s mended drops off the list, and the receipts rebuilt last time are kept.
            </li>
          </ul>
          )}
          <ol className="week-plan">
            {weeks.map((week) => (
              <li key={week.week} className="week">
                <div className="week-name">
                  <span className="field-main">Week {week.week}</span>
                  <span className="field-note block">{weekDates(week.from, week.to)}</span>
                </div>
                <div>
                  <h3 className="week-goal">{week.goal}</h3>
                  {week.fixes.length === 0 ? (
                    <p>{week.detail}</p>
                  ) : (
                    <ul className="week-fixes">
                      {week.fixes.map((item) => (
                        <li key={item.id}>
                          {item.fixed ? (
                            <span className="break-fixed">
                              <CheckedShape checked />
                              <span>{item.fixed}</span>
                            </span>
                          ) : (
                            <>
                              {item.fix}
                              {!frozen && <span className="field-note block">Where: {item.where}</span>}
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {started && !frozen ? (
                    <div className="week-owner">
                      <label htmlFor={`owner-${week.week}`}>Week {week.week} owner</label>
                      <select id={`owner-${week.week}`} className="input" value={week.owner} onChange={(e) => void changeOwner(week.week, e.target.value)}>
                        {!people.includes(week.owner) && <option value={week.owner}>{week.owner} (no longer here)</option>}
                        {people.map((name) => (
                          <option key={name}>{name}</option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <p className="field-note">{frozen ? (started ? `${week.owner} was to own this week. Nobody does now: the rescue ${decision ? "closed with its decision" : "was set aside"}.` : `${week.owner} would have owned this week.`) : `${week.owner} would own this week.`}</p>
                  )}
                  <p className="field-note">Done when: {week.done_when}</p>
                  {week.week === 4 && decision && (
                    <p className="break-fixed" data-testid="decided">
                      <CheckedShape checked />
                      <span>
                        Decided on {dateOnly(decision.at)}: {decision.choice === "go" ? "go" : decision.choice === "no_go" ? "no-go" : "signed"}. <Link href={`/receipts/${decision.id}`}>See the signed decision</Link>
                      </span>
                    </p>
                  )}
                  {week.week === 4 && started && !frozen && report.pending && (
                    <p className="field-note" data-testid="decision-pending">
                      A go or no-go is written, by {report.pending.by}, and is waiting for a named approver&apos;s stamp. This report shows the decision once it&apos;s signed. The way to it is at the top of this page.
                    </p>
                  )}
                  {week.week === 4 && started && !frozen && !report.pending && (
                    <p className="field-note" data-testid="decision-note">
                      Write the go or no-go from the top of this page. It&apos;s a short form: go or no-go, and why. It&apos;s saved as a receipt, and a named approver other than its writer signs it. Once it&apos;s signed, this report shows the decision and the rescue is closed.
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="paper" aria-labelledby="trail-title">
          <h2 id="trail-title" className="paper-title">
            The trail, rebuilt
          </h2>
          {receipts.length ? (
            <>
              <p className="trail-intro">
                {receipts.length === 1 ? "1 receipt" : `${receipts.length} receipts`} rebuilt from the pilot log. None were signed. Gaps are marked, not guessed.
              </p>
              <ol className="trail">
                {receipts.map((receipt) => {
                  const gaps = GAP_FIELDS.filter((field) => field.missing(receipt)).map((field) => field.word);
                  const cost = !isGap(receipt.cost) && receipt.cost.total_usd !== undefined ? receipt.cost.total_usd : null;
                  return (
                    <li key={receipt.id} className="line">
                      <Link href={`/receipts/${receipt.id}`} data-line-link>
                        {receipt.work.title}
                      </Link>
                      <span className={`line-status${cost === null ? "" : " figure"}`}>{cost === null ? "Not recorded" : dollars(Math.round(cost * 100))}</span>
                      <span className="line-sub">
                        {receipt.rebuilt?.dated ? dateOnly(receipt.rebuilt.dated) : "No date in the log"}. Missing: {gaps.join(", ")}.
                      </span>
                    </li>
                  );
                })}
              </ol>
              <dl className="totals" aria-label="Totals">
                <div>
                  <dt>
                    On the pilot log, from {facts.log_total.from} of {facts.log_total.of} {facts.log_total.of === 1 ? "piece" : "pieces"}
                  </dt>
                  <dd>{dollars(facts.log_total.cents)}</dd>
                </div>
                {rescue.spend && (
                  <div>
                    <dt>In the spend sheet</dt>
                    <dd>{dollars(rescue.spend.cents)}</dd>
                  </div>
                )}
                {facts.untied_cents > 0 && (
                  <div>
                    <dt>Not tied to any piece of work</dt>
                    <dd>{dollars(facts.untied_cents)}</dd>
                  </div>
                )}
              </dl>
            </>
          ) : (
            <p className="trail-intro">No pilot log was brought in, so there are no pieces of work to rebuild. The breaks above say what to do first.</p>
          )}
        </section>

        {earlier.length > 0 && (
          <section className="paper" aria-labelledby="earlier-title" data-testid="earlier-receipts">
            <h2 id="earlier-title" className="paper-title">
              Rebuilt before
            </h2>
            <p className="field-note">Each time this pilot was brought in again, the receipts rebuilt the time before were kept as they were. They aren&apos;t part of the trail above any more.</p>
            {earlier.map((time, index) => (
              <details key={time.at} className="rescue-details">
                <summary>
                  {index === 0 ? "The first time" : `Time ${index + 1}`}: {time.receipts.length === 1 ? "1 receipt" : `${time.receipts.length} receipts`}, replaced on {dateOnly(time.at)} by {time.by}
                </summary>
                {time.receipts.length === 0 ? (
                  <p className="field-note">No receipts were rebuilt that time, because no pilot log was brought in.</p>
                ) : (
                  <ul className="aside-list">
                    {time.receipts.map((old) => (
                      <li key={old.id}>
                        <Link href={`/receipts/${old.id}`}>{old.title}</Link>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            ))}
          </section>
        )}

        <section className="paper" aria-labelledby="files-title">
          <h2 id="files-title" className="paper-title">
            What it left behind
          </h2>
          <p>
            {rescue.files.length === 1 ? "1 file" : `${rescue.files.length} files`}, each noted by its fingerprint.
            {rescue.log || rescue.spend ? ` The ${[rescue.log && "pilot log", rescue.spend && "spend sheet"].filter(Boolean).join(" and the ")} ${rescue.log && rescue.spend ? "are" : "is"} kept on this desk.` : ""} The rest stay where you keep them.
          </p>
          {rescue.log && (
            <p className="field-note">
              <a href={`/api/desk/files/${rescue.log.sha256}`} download>
                Download the pilot log as it was brought in
              </a>
            </p>
          )}
          {rescue.files.length > 0 && (
            <details className="rescue-details">
              <summary>See every file</summary>
              <ul className="line-list file-list">
                {rescue.files.map((file) => (
                  <li key={`${file.folder}/${file.name}`}>
                    <span className="figure">{fingerprintShort(file.sha256)}</span>
                    <span>
                      {file.name}, {sizeWords(file.size)}. {groupWord(file.group).replace(/^./, (c) => c.toUpperCase())}. {tiedTo(file.sha256)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <SetAside rescues={others} />
      </div>
    </div>
  );
}

