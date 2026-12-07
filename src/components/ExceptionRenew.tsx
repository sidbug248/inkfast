"use client";

// Renewing an approved exception on signed work: a new last day, added later and chained onto the seal. It sits on
// the rail. When the exception has run out it's open, since that's the thing to do next; otherwise it waits behind
// a quiet button.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deskPost } from "@/lib/desk-api";
import { dateOnly } from "@/lib/format";

/** check: the check the exception is on. name: how the button names it, when the receipt has more than one. at: keeps ids apart. */
export function ExceptionRenew({ id, check, name, at = 0, renewers, min, max, until, lapsed }: { id: string; check: string; name?: string; at?: number; renewers: string[]; min: string; max: string; until: string | null; lapsed: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(lapsed);
  const [by, setBy] = useState(renewers[0] ?? "");
  const [day, setDay] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dayRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // Opening moves to the first thing to fill in; closing goes back to the button that opened it.
  useEffect(() => {
    if (open && !wasOpen.current) dayRef.current?.focus();
    if (!open && wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!renewers.length) {
    return <p data-testid="no-renewer">Nobody on this desk can renew it now. Someone the policy lets sign this receipt can, once they&apos;re added in Setup.</p>;
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!day) {
      setError("Pick the new last day.");
      dayRef.current?.focus();
      return;
    }
    setBusy(true);
    const reply = await deskPost(`/api/desk/receipts/${id}/renew-exception`, { by, until: day, check });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.fields?.until ?? reply.fields?.by ?? reply.fields?.check ?? reply.error);
      dayRef.current?.focus();
      return;
    }
    setError("");
    router.refresh();
  };

  if (!open) {
    return (
      <button type="button" className="text-button" ref={opener} onClick={() => setOpen(true)} aria-label={name ? `Renew the exception on \u201c${name}\u201d` : undefined}>
        Renew the exception
      </button>
    );
  }

  return (
    <form className="form-stack" onSubmit={submit} noValidate data-testid="renew-exception">
      <div className="field-group">
        <label htmlFor={`renew-until-${at}`}>New last day{name ? ` for \u201c${name}\u201d` : ""}</label>
        <p id={`renew-until-note-${at}`} className="field-note">
          {until ? `It ${lapsed ? "held" : "holds"} until ${dateOnly(until)}. ` : ""}Pick a day up to a year away. The renewal is added to the receipt, dated and named. What was signed doesn&apos;t change.
        </p>
        <input
          id={`renew-until-${at}`}
          ref={dayRef}
          className="input"
          type="date"
          min={min}
          max={max}
          value={day}
          onChange={(event) => setDay(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `renew-until-error-${at} renew-until-note-${at}` : `renew-until-note-${at}`}
        />
        {error && (
          <p id={`renew-until-error-${at}`} className="field-error">
            {error}
          </p>
        )}
      </div>
      <div className="field-group">
        <label htmlFor={`renew-by-${at}`}>Who is renewing it</label>
        <select id={`renew-by-${at}`} className="input" value={by} onChange={(event) => setBy(event.target.value)}>
          {renewers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="action-row">
        <button type="submit" className="button" disabled={busy}>
          Renew the exception
        </button>
        {!lapsed && (
          <button type="button" className="text-button" onClick={() => setOpen(false)}>
            Not now
          </button>
        )}
      </div>
    </form>
  );
}
