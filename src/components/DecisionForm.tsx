"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deskPost } from "@/lib/desk-api";
import type { Receipt } from "@/lib/types";
import { useWho } from "@/lib/use-who";

type Props = {
  rescue: { id: string; name: string };
  people: { name: string; can_sign: boolean }[];
  policyName: string;
  /** Where the rescue stands, in a few plain lines, so the decision is made with the facts beside it. */
  standing: string[];
  /** Where today falls in the plan, and what's still open, so an early decision is made knowingly. */
  timing: string;
  /** A replacement for a withdrawn go or no-go starts from the old one's answers. */
  start?: { decision?: "go" | "no_go"; why?: string; replaces?: { id: string; title: string; reason?: string } };
};

/** Week 4's go or no-go: which way, why, who is writing it. Policy rates it high risk, so a named approver signs it. */
export function DecisionForm({ rescue, people, policyName, standing, timing, start }: Props) {
  const router = useRouter();
  const names = people.map((person) => person.name);
  const [decision, setDecision] = useState<"go" | "no_go" | "">(start?.decision ?? "");
  const [why, setWhy] = useState(start?.why ?? "");
  const [by, setBy] = useWho(names, names[0] ?? "");
  const [read, setRead] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  // Set when a save has just been refused. Focus moves to the first problem then, and only then: a message
  // clearing as someone types must never pull the cursor out of the box they're typing in.
  const justRefused = useRef(false);
  // Whoever writes the decision can't sign it, so only the other named approvers count.
  const approvers = people.filter((person) => person.can_sign && person.name !== by).map((person) => person.name);

  useEffect(() => {
    if (!justRefused.current) return;
    justRefused.current = false;
    (form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? summary.current)?.focus();
  }, [errors]);

  const clear = (field: string) =>
    setErrors((found) => {
      if (!found[field]) return found;
      const rest = { ...found };
      delete rest[field];
      delete rest.form;
      return rest;
    });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const reply = await deskPost<{ receipt: Receipt }>("/api/desk/receipts", {
      decides: rescue.id,
      decision,
      outcome: { type: "decision", summary: why, private: false },
      made_by: { name: by },
      read_report: read,
      ...(start?.replaces ? { replaces: start.replaces.id } : {}),
    });
    setSaving(false);
    if (!reply.ok) {
      justRefused.current = true;
      setErrors({ ...reply.fields, form: reply.error });
      return;
    }
    setErrors({});
    router.push(`/receipts/${reply.data.receipt.id}?saved=1`);
    router.refresh();
  };

  const problems = Object.entries(errors).filter(([field]) => field !== "form");
  const invalid = (id: string, message?: string) => (message ? { "aria-invalid": true as const, "aria-describedby": id } : {});
  const problem = (id: string, message?: string) =>
    message ? (
      <p id={id} className="field-error">
        {message}
      </p>
    ) : null;

  return (
    <form className="rescue-import receipt-form" ref={form} onSubmit={submit} noValidate data-testid="decision-form">
      <section className="paper">
        <div className="receipt-head">
          <p className="receipt-meta">Pilot rescue. The go or no-go. No ink, no go.</p>
          <h1 className="form-title rescue-step-title">Go or no-go on the {rescue.name} pilot?</h1>
          <p className="field-note" data-testid="decision-timing">
            {timing}
          </p>
        </div>
        <div className="form-stack">
          {start?.replaces && (
            <p className="field-note" data-testid="replaces-note">
              This replaces <span className="field-main">{start.replaces.title}</span>, which was withdrawn.{start.replaces.reason ? ` The reason given for withdrawing it: ${start.replaces.reason}${/[.!?]$/.test(start.replaces.reason) ? "" : "."}` : ""} This form starts from the old answers, so change what was wrong. The withdrawn receipt stays as it is, and its pages will point here once this one is signed.
            </p>
          )}
          <fieldset className="choice-list" {...invalid("g-decision-error", errors.decision)}>
            <legend>The decision</legend>
            <label className="choice">
              <input
                type="radio"
                name="decision"
                checked={decision === "go"}
                onChange={() => {
                  setDecision("go");
                  clear("decision");
                }}
              />
              <span>
                <span className="field-main">Go.</span> <span className="field-note">The pilot carries on.</span>
              </span>
            </label>
            <label className="choice">
              <input
                type="radio"
                name="decision"
                checked={decision === "no_go"}
                onChange={() => {
                  setDecision("no_go");
                  clear("decision");
                }}
              />
              <span>
                <span className="field-main">No-go.</span> <span className="field-note">The pilot stops.</span>
              </span>
            </label>
            {problem("g-decision-error", errors.decision)}
          </fieldset>
          <div className="field-group">
            <label htmlFor="g-why">Why? A sentence or two.</label>
            <textarea
              id="g-why"
              className="input"
              rows={4}
              maxLength={600}
              value={why}
              onChange={(e) => {
                setWhy(e.target.value);
                clear("outcome");
              }}
              {...invalid("g-why-error", errors.outcome)}
            />
            {problem("g-why-error", errors.outcome)}
          </div>
          <div className="field-group">
            <label htmlFor="g-by">Who is writing this?</label>
            <select
              id="g-by"
              className="input"
              value={by}
              onChange={(e) => {
                setBy(e.target.value);
                clear("made_by");
              }}
              aria-invalid={errors.made_by ? true : undefined}
              aria-describedby={errors.made_by ? "g-by-error g-by-note" : "g-by-note"}
            >
              {names.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            {names.length === 1 ? (
              <p id="g-by-note" className="field-note" data-testid="no-second-approver">
                You&apos;re the only person on this desk. A go or no-go needs a second person to sign it, so you can&apos;t sign this one yourself. You can save it now. It waits until you add a second person in Setup as a named approver.
              </p>
            ) : approvers.length > 0 ? (
              <p id="g-by-note" className="field-note">
                Writing it isn&apos;t signing it. Someone other than the writer signs it on the next screen: {approvers.join(" or ")}.
              </p>
            ) : (
              <p id="g-by-note" className="field-note" data-testid="no-second-approver">
                Nobody but {by} can sign on this desk, and a go or no-go needs someone other than its writer to sign it. You can save it now. Then add a second named approver in Setup, and they sign it.
              </p>
            )}
            {problem("g-by-error", errors.made_by)}
          </div>
          <div className="field-group">
            <label className="choice">
              <input
                id="g-read"
                type="checkbox"
                checked={read}
                onChange={(e) => {
                  setRead(e.target.checked);
                  clear("read_report");
                }}
                {...invalid("g-read-error", errors.read_report)}
              />
              <span>I&apos;ve read the rescue report for {rescue.name}.</span>
            </label>
            <p className="field-note">
              The report is what this decision rests on, so the receipt names it as its source, checked by whoever writes this.{" "}
              <Link href={`/rescue/${rescue.id}`}>Read the rescue report</Link>
            </p>
            {problem("g-read-error", errors.read_report)}
          </div>
          {Object.keys(errors).length > 0 && (
            <div className="error-summary" role="alert" tabIndex={-1} ref={summary} data-testid="form-error">
              <p className="field-main">{problems.length === 0 ? errors.form : problems.length === 1 ? "One thing needs another look." : `${problems.length} things need another look.`} Nothing was saved.</p>
              {problems.length > 0 && (
                <ul>
                  {problems.map(([field, message]) => (
                    <li key={field}>{message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="action-row">
            <button type="submit" className="button button--primary" disabled={saving}>
              Save the decision
            </button>
            <Link className="text-button" href={`/rescue/${rescue.id}`}>
              Back to the rescue report
            </Link>
          </div>
        </div>
      </section>
      <aside className="rail">
        <p className="rail-label">Where the rescue stands</p>
        {standing.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p className="rail-label">What saving does</p>
        <p>It makes a receipt for the decision. Under your {policyName} policy a go or no-go is high risk, so a named approver signs it, and never the person who wrote it.</p>
        <p>Once it&apos;s signed, the rescue report shows the decision and the rescue is closed.</p>
      </aside>
    </form>
  );
}
