"use client";

// Marking a signed receipt's next step done, or undoing that. It sits under "What happens next" on the rail, behind
// a quiet button. The mark is added to the receipt, dated and named, and chained onto the seal: what was signed
// doesn't change.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deskPost } from "@/lib/desk-api";
import { dateOnly } from "@/lib/format";

/** done: who marked it done and when, or null. people: who on the desk may mark it. owner: who owns the step. */
export function NextStepMark({ id, done, people, owner }: { id: string; done: { by: string; at: string } | null; people: string[]; owner: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState(people.includes(owner) ? owner : (people[0] ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const whoRef = useRef<HTMLSelectElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // Opening moves to the one thing to choose; closing goes back to the button that opened it.
  useEffect(() => {
    if (open && !wasOpen.current) whoRef.current?.focus();
    if (!open && wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!people.length) return null;

  const action = done ? "Mark it not done" : "Mark it done";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const reply = await deskPost(`/api/desk/receipts/${id}/next-step`, { by, done: !done });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.fields?.by ?? reply.error);
      whoRef.current?.focus();
      return;
    }
    setError("");
    setOpen(false);
    router.refresh();
  };

  return (
    <div data-testid="next-step-mark">
      {done && (
        <p data-testid="next-step-done-rail">
          Done. {done.by} marked it on {dateOnly(done.at)}.
        </p>
      )}
      {open ? (
        <form className="form-stack" onSubmit={submit} noValidate>
          <div className="field-group">
            <label htmlFor={`next-step-by-${id}`}>{done ? "Who says it isn't done" : "Who is marking it done"}</label>
            <p id={`next-step-note-${id}`} className="field-note">
              {done ? "It goes back to waiting on its owner." : "It stops waiting on its owner."} This is added to the receipt, dated and named. What was signed doesn&apos;t change.
            </p>
            <select
              id={`next-step-by-${id}`}
              ref={whoRef}
              className="input"
              value={by}
              onChange={(event) => setBy(event.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `next-step-error-${id} next-step-note-${id}` : `next-step-note-${id}`}
            >
              {people.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            {error && (
              <p id={`next-step-error-${id}`} className="field-error">
                {error}
              </p>
            )}
          </div>
          <div className="action-row">
            <button type="submit" className="button" disabled={busy}>
              {action}
            </button>
            <button type="button" className="text-button" onClick={() => setOpen(false)}>
              Not now
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="text-button" ref={opener} onClick={() => setOpen(true)}>
          {done ? "It isn't done yet" : "Mark it done"}
        </button>
      )}
    </div>
  );
}
