"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useWho } from "@/lib/use-who";
import { deskPost } from "@/lib/desk-api";
import type { Outcome } from "@/lib/types";

type Person = { name: string };

function Choose({ id, label, value, onChange, people }: { id: string; label: string; value: string; onChange: (value: string) => void; people: Person[] }) {
  return (
    <div className="field-group">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)}>
        {people.map((person) => (
          <option key={person.name} value={person.name}>
            {person.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Takes work back. It has to say why. For signed work the reason shows on its verify link; for unsigned work it's kept on the receipt. Signed work gets told what that means first. */
export function WithdrawForm({ id, people, onCancel, signed = false, onDone }: { id: string; people: Person[]; onCancel: () => void; signed?: boolean; onDone?: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [by, setBy] = useWho(people.map((person) => person.name), people[0]?.name ?? "");
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => field.current?.focus(), []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const reply = await deskPost(`/api/desk/receipts/${id}/withdraw`, { reason, by });
    if (!reply.ok) {
      setError(reply.fields.reason ?? reply.fields.by ?? reply.error);
      field.current?.focus();
      return;
    }
    onDone?.();
    router.refresh();
  };

  return (
    <form className="approve-form rail-split" onSubmit={submit} noValidate>
      <div className="field-group">
        <label htmlFor="withdraw-reason">Why is this being withdrawn?</label>
        <textarea id="withdraw-reason" ref={field} className="input" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={error ? true : undefined} aria-describedby={error ? "withdraw-error" : "withdraw-note"} />
        {error ? (
          <p id="withdraw-error" className="field-error">
            {error}
          </p>
        ) : (
          <p id="withdraw-note" className="field-note">
            {signed ? "Anyone with the link can read this." : "The reason is kept on the receipt."}
          </p>
        )}
      </div>
      <Choose id="withdraw-by" label="Who is withdrawing it" value={by} onChange={setBy} people={people} />
      {signed && <p className="field-main">Everyone with the link will see No, including links you&apos;ve already sent. What was signed stays on record. This can&apos;t be undone.</p>}
      <div className="action-row">
        <button type="submit" className="button button--primary">
          {signed ? "Withdraw this signed receipt" : "Withdraw this receipt"}
        </button>
        <button type="button" className="button" onClick={onCancel}>
          Keep it
        </button>
      </div>
    </form>
  );
}

/** Reads a typed amount. Nothing typed is left out. Anything unreadable goes as NaN, for the server to refuse. */
const amount = (value: string) => {
  const clean = value.replace(/[$,\s]/g, "");
  return clean === "" ? undefined : Number(clean);
};

type Part = "total_usd" | "tokens" | "tool_fees_usd" | "hours";
const PART_LABEL: Record<Part, string> = { total_usd: "Total, in dollars", hours: "People's hours", tokens: "Tokens, if you track them", tool_fees_usd: "Tool fees, if you track them" };

export type Later = "update" | "outcome" | "cost";

/**
 * Something added to a signed receipt, one thing at a time. None of it touches what was signed: it chains onto the
 * seal, dated by the server, carrying the name picked here.
 */
export function AddLater({ id, kind, people, blankParts = [], onCancel, onDone }: { id: string; kind: Later; people: Person[]; blankParts?: Part[]; onCancel: () => void; onDone: (by: string) => void }) {
  const router = useRouter();
  const [words, setWords] = useState("");
  const [type, setType] = useState<Outcome["type"] | "">("");
  const [cost, setCost] = useState<Partial<Record<Part, string>>>({});
  const [isPrivate, setIsPrivate] = useState(false);
  const [by, setBy] = useWho(people.map((person) => person.name), people[0]?.name ?? "");
  const [error, setError] = useState("");
  const first = useRef<HTMLFormElement>(null);

  useEffect(() => first.current?.querySelector<HTMLElement>("textarea, input, select")?.focus(), []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const value =
      kind === "update"
        ? { text: words, private: isPrivate }
        : kind === "outcome"
          ? { ...(type ? { type } : {}), ...(words.trim() ? { summary: words } : {}), private: isPrivate }
          : { ...Object.fromEntries(blankParts.map((part) => [part, amount(cost[part] ?? "")])), private: isPrivate };
    const reply = await deskPost(`/api/desk/receipts/${id}/add`, { field: kind, value, by });
    if (!reply.ok) {
      setError(reply.fields.value ?? reply.fields.by ?? reply.error);
      first.current?.querySelector<HTMLElement>("textarea, input, select")?.focus();
      return;
    }
    onDone(by);
    router.refresh();
  };

  const invalid = error ? { "aria-invalid": true as const, "aria-describedby": "add-error" } : {};

  return (
    <form className="approve-form rail-split" onSubmit={submit} ref={first} noValidate>
      {kind === "update" && (
        <div className="field-group">
          <label htmlFor="add-update">What&apos;s happened since?</label>
          <textarea id="add-update" className="input" rows={2} value={words} onChange={(event) => setWords(event.target.value)} {...invalid} />
        </div>
      )}
      {kind === "outcome" && (
        <>
          <div className="field-group">
            <label htmlFor="add-type">What it produced</label>
            <select id="add-type" className="input" value={type} onChange={(event) => setType(event.target.value as Outcome["type"] | "")} {...invalid}>
              <option value="">Not sure</option>
              <option value="deliverable">A deliverable</option>
              <option value="decision">A decision</option>
              <option value="number">A number</option>
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="add-outcome">In a sentence</label>
            <input id="add-outcome" className="input" value={words} onChange={(event) => setWords(event.target.value)} />
          </div>
        </>
      )}
      {kind === "cost" && (
        <>
          <p className="field-note">Fill in what you know. What was already signed doesn&apos;t change.</p>
          {blankParts.map((part, index) => (
            <div className="field-group" key={part}>
              <label htmlFor={`add-${part}`}>{PART_LABEL[part]}</label>
              <input id={`add-${part}`} className="input" inputMode="decimal" value={cost[part] ?? ""} onChange={(event) => setCost((typed) => ({ ...typed, [part]: event.target.value }))} {...(index === 0 ? invalid : {})} />
            </div>
          ))}
        </>
      )}
      {error && (
        <p id="add-error" className="field-error" role="alert">
          {error}
        </p>
      )}
      <Choose id="add-by" label="Who is adding this" value={by} onChange={setBy} people={people} />
      <label className="toggle">
        <input type="checkbox" role="switch" checked={isPrivate} onChange={(event) => setIsPrivate(event.target.checked)} />
        <span>
          Private <span className="toggle-state" aria-hidden>{isPrivate ? "on" : "off"}</span>
        </span>
      </label>
      <p className="field-note">It&apos;s dated today and carries this name. What was signed doesn&apos;t change.</p>
      <div className="action-row">
        <button type="submit" className="button">
          {kind === "update" ? "Add the update" : kind === "outcome" ? "Add the outcome" : "Add to the cost"}
        </button>
        <button type="button" className="text-button" onClick={onCancel}>
          Close
        </button>
      </div>
    </form>
  );
}
