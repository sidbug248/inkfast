"use client";

import { useEffect, useRef, useState } from "react";
import { demo, useDemo } from "@/lib/demo-store";
import { canVibrate } from "@/lib/stamp-feedback";
import type { Exceptionable } from "@/lib/outcome";
import type { ApprovedException, Finished, NextStep } from "@/lib/types";

type Choice = "" | "more" | "done";

/** What a signature carries beyond who signs and what happens next. */
export type StampExtra = {
  /** Checks approved as exceptions, each with a reason and a last day. */
  exceptions: ApprovedException[];
  /** Sources that are files on another computer: whether Inkfast may open them over the network to fingerprint them. */
  networkFiles?: boolean;
};

export function ApproveForm({
  suggestion,
  people,
  signers,
  preferred,
  windDown,
  test = false,
  exceptionDays,
  exceptionable = [],
  networkFiles = [],
  onApprove,
  onCancel,
}: {
  suggestion?: NextStep;
  people: { name: string }[];
  /** Who this policy lets sign this receipt. The server checks again. */
  signers: string[];
  preferred?: string;
  /** Signing a no-go: the pilot stops, so this asks who winds it down, and "nothing next" isn't offered. */
  windDown?: { pilot: string };
  /** A test receipt: signing it shows how Inkfast works, and approves nothing. */
  test?: boolean;
  /** The first and last day an approved exception may end on. */
  exceptionDays?: { min: string; max: string };
  /** Checks that are Fail or Unknown, which the signer may approve as exceptions. A blocking one has to be, to sign. */
  exceptionable?: Exceptionable[];
  /** Sources that are files on another computer. Signing asks first whether Inkfast may open them. */
  networkFiles?: { title: string; path: string }[];
  /** Resolves with what went wrong, by field, or null if it was stamped. */
  onApprove: (next: NextStep | Finished, approver: string, extra: StampExtra) => Promise<Record<string, string> | null>;
  /** Opened from work that needs a fix: it can be closed again without signing. */
  onCancel?: () => void;
}) {
  const { sound, haptics } = useDemo();
  const [approver, setApprover] = useState(preferred && signers.includes(preferred) ? preferred : (signers[0] ?? ""));
  // Nothing is picked until someone picks it, unless the desk already suggested a next step.
  const [choice, setChoice] = useState<Choice>(suggestion || windDown ? "more" : "");
  const [action, setAction] = useState(windDown ? `Wind down the ${windDown.pilot} pilot and tell the people who used it.` : (suggestion?.action ?? ""));
  // Who winds a pilot down is the question itself, so nobody is picked for it in advance.
  const [owner, setOwner] = useState(windDown ? "" : (suggestion?.owner ?? people[0]?.name ?? ""));
  const [by, setBy] = useState(suggestion?.by ?? "");
  // Each check that could be an exception: whether it's chosen, why, and its last day. One that blocks starts chosen.
  const [chosen, setChosen] = useState<Record<string, { on: boolean; reason: string; until: string }>>(() =>
    Object.fromEntries(exceptionable.map((check) => [check.name, { on: check.blocking, reason: "", until: "" }])),
  );
  const pick = (name: string, change: Partial<{ on: boolean; reason: string; until: string }>) => setChosen((all) => ({ ...all, [name]: { ...all[name], ...change } }));
  // Nothing is picked: opening a file on another computer is a choice made on purpose.
  const [network, setNetwork] = useState<"" | "yes" | "no">("");
  const networkRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<{ network?: string; approver?: string; choice?: string; action?: string; owner?: string; by?: string; reason?: string; until?: string; form?: string; ex?: Record<string, string> }>({});
  const [vibrates, setVibrates] = useState(false);
  const approverRef = useRef<HTMLSelectElement>(null);
  const choiceRef = useRef<HTMLInputElement>(null);
  const actionRef = useRef<HTMLTextAreaElement>(null);
  const ownerRef = useRef<HTMLSelectElement>(null);
  const byRef = useRef<HTMLInputElement>(null);
  const formError = useRef<HTMLParagraphElement>(null);

  useEffect(() => setVibrates(canVibrate()), []);

  const show = (found: typeof errors) => {
    setErrors(found);
    const firstException = Object.keys(found.ex ?? {})[0];
    if (firstException) document.getElementById(`exception-${firstException}`)?.focus();
    else if (found.network) networkRef.current?.focus();
    else if (found.approver) approverRef.current?.focus();
    else if (found.choice) choiceRef.current?.focus();
    else if (found.action) actionRef.current?.focus();
    else if (found.owner) ownerRef.current?.focus();
    else if (found.by) byRef.current?.focus();
  };

  // Focus follows the message the moment it exists.
  useEffect(() => {
    if (errors.form) formError.current?.focus();
  }, [errors]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found: typeof errors = {};
    const ex: Record<string, string> = {};
    exceptionable.forEach((check, at) => {
      const choice = chosen[check.name];
      if (check.blocking && !choice.on) ex[`on-${at}`] = `\u201c${check.name}\u201d ${check.outcome === "fail" ? "failed" : "hasn't been run"}. Approve it as an exception, or fix it, before this is signed.`;
      if (choice.on && !choice.reason.trim()) ex[`reason-${at}`] = "Say why you're approving it anyway.";
      if (choice.on && !choice.until) ex[`until-${at}`] = "Pick the last day this exception holds.";
    });
    if (Object.keys(ex).length) found.ex = ex;
    if (networkFiles.length && !network) found.network = `Choose whether Inkfast may open ${networkFiles.length === 1 ? "the file" : "the files"} on another computer.`;
    if (!approver) found.approver = "Say who is signing this.";
    if (!choice) found.choice = "Choose one: say what happens next, or mark this as finished.";
    if (choice === "more") {
      if (!action.trim()) found.action = "Write what happens next, so someone can act on it.";
      if (!owner) found.owner = windDown ? "Pick who winds the pilot down." : "Pick who owns what happens next.";
    }
    show(found);
    if (Object.keys(found).length) return;

    const problems = await onApprove(choice === "done" ? { finished: true } : { action: action.trim(), owner, ...(by ? { by } : {}) }, approver, {
      exceptions: exceptionable.filter((check) => chosen[check.name].on).map((check) => ({ check: check.name, reason: chosen[check.name].reason.trim(), until: chosen[check.name].until })),
      ...(networkFiles.length ? { networkFiles: network === "yes" } : {}),
    });
    if (!problems) return;
    const anyField =
      problems.network_files || problems.approver || problems.next_choice || problems.next_action || problems.next_owner || problems.next_by;
    show({
      network: problems.network_files,
      approver: problems.approver,
      choice: problems.next_choice,
      action: problems.next_action,
      owner: problems.next_owner,
      by: problems.next_by,
      form: problems.exceptions ?? (anyField ? undefined : (problems.blockers ?? problems.form)),
    });
  };

  const ownerField = (
    <div className="field-group">
      <label htmlFor="next-owner">{windDown ? "Who winds it down" : "Who owns it"}</label>
      <select id="next-owner" ref={ownerRef} className="input" value={owner} onChange={(event) => setOwner(event.target.value)} aria-invalid={errors.owner ? true : undefined} aria-describedby={errors.owner ? "next-owner-error" : undefined}>
        {windDown && <option value="">Pick who</option>}
        {people.map((person) => (
          <option key={person.name} value={person.name}>
            {person.name}
          </option>
        ))}
      </select>
      {errors.owner && (
        <p id="next-owner-error" className="field-error">
          {errors.owner}
        </p>
      )}
    </div>
  );
  const actionField = (
    <div className="field-group">
      <label htmlFor="next-action">{windDown ? "What winding it down means" : "What happens"}</label>
      <textarea id="next-action" ref={actionRef} className="input" rows={3} value={action} onChange={(event) => setAction(event.target.value)} aria-invalid={errors.action ? true : undefined} aria-describedby={errors.action ? "next-action-error" : undefined} />
      {errors.action && (
        <p id="next-action-error" className="field-error">
          {errors.action}
        </p>
      )}
    </div>
  );
  const byField = (
    <div className="field-group">
      <label htmlFor="next-by">By when, if there&apos;s a date</label>
      <input id="next-by" ref={byRef} className="input" type="date" value={by} onChange={(event) => setBy(event.target.value)} aria-invalid={errors.by ? true : undefined} aria-describedby={errors.by ? "next-by-error" : undefined} />
      {errors.by && (
        <p id="next-by-error" className="field-error">
          {errors.by}
        </p>
      )}
    </div>
  );

  return (
    <form className="approve-form" onSubmit={submit} noValidate>
      {exceptionable.length > 0 && (
        <fieldset className="choice-list exception-checks" data-testid="exception-checks" aria-describedby="exception-checks-note">
          <legend>{exceptionable.some((check) => check.blocking) ? "Approve these checks as exceptions?" : "Approve a check as an exception?"}</legend>
          <p id="exception-checks-note" className="field-note">
            An exception is sealed with your signature, with your reason and its last day, up to a year away. After that day, the check counts as a fail until someone renews it.
          </p>
          {exceptionable.map((check, at) => {
            const choice = chosen[check.name];
            const problem = (key: string) => errors.ex?.[`${key}-${at}`];
            return (
              <div className="form-stack" key={check.name}>
                <label className="choice">
                  <input
                    id={`exception-on-${at}`}
                    type="checkbox"
                    checked={choice.on}
                    onChange={(event) => pick(check.name, { on: event.target.checked })}
                    aria-invalid={problem("on") ? true : undefined}
                    aria-describedby={problem("on") ? `exception-on-error-${at} exception-state-${at}` : `exception-state-${at}`}
                  />
                  <span>
                    Approve “{check.name}” as an exception
                    <span id={`exception-state-${at}`} className="field-note block">
                      {check.outcome === "fail" ? "It failed." : check.blocking ? "It hasn't been run yet." : "It's marked passed, but no evidence is attached."}
                      {check.blocking ? " This can't be signed unless it's approved as an exception." : ""}
                    </span>
                  </span>
                </label>
                {problem("on") && (
                  <p id={`exception-on-error-${at}`} className="field-error">
                    {problem("on")}
                  </p>
                )}
                {choice.on && (
                  <div className="form-stack choice-more">
                    <div className="field-group">
                      <label htmlFor={`exception-reason-${at}`}>Why approve “{check.name}” anyway?</label>
                      <textarea
                        id={`exception-reason-${at}`}
                        className="input"
                        rows={3}
                        maxLength={500}
                        value={choice.reason}
                        onChange={(event) => pick(check.name, { reason: event.target.value })}
                        aria-invalid={problem("reason") ? true : undefined}
                        aria-describedby={problem("reason") ? `exception-reason-error-${at}` : undefined}
                      />
                      {problem("reason") && (
                        <p id={`exception-reason-error-${at}`} className="field-error">
                          {problem("reason")}
                        </p>
                      )}
                    </div>
                    <div className="field-group">
                      <label htmlFor={`exception-until-${at}`}>Last day of the exception on “{check.name}”</label>
                      <input
                        id={`exception-until-${at}`}
                        className="input"
                        type="date"
                        required
                        min={exceptionDays?.min}
                        max={exceptionDays?.max}
                        value={choice.until}
                        onChange={(event) => pick(check.name, { until: event.target.value })}
                        aria-invalid={problem("until") ? true : undefined}
                        aria-describedby={problem("until") ? `exception-until-error-${at}` : undefined}
                      />
                      {problem("until") && (
                        <p id={`exception-until-error-${at}`} className="field-error">
                          {problem("until")}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
      {networkFiles.length > 0 && (
        <fieldset className="choice-list" data-testid="network-files" aria-describedby={errors.network ? "network-files-error network-files-note" : "network-files-note"}>
          <legend>{networkFiles.length === 1 ? "Open a file on another computer?" : "Open files on another computer?"}</legend>
          <p id="network-files-note" className="field-note">
            {networkFiles.length === 1 ? `“${networkFiles[0].title}” is a file on another computer: ${networkFiles[0].path}.` : `These sources are files on another computer: ${networkFiles.map((file) => `“${file.title}” (${file.path})`).join(", ")}.`}{" "}
            To fingerprint {networkFiles.length === 1 ? "it" : "them"}, Inkfast has to open {networkFiles.length === 1 ? "it" : "them"} over the network, and Windows sends that computer your sign-in when it does. Only say yes if you trust that computer.
          </p>
          <label className="choice">
            <input ref={networkRef} type="radio" name="network-files" checked={network === "yes"} aria-invalid={errors.network ? true : undefined} onChange={() => setNetwork("yes")} />
            <span>Yes, open {networkFiles.length === 1 ? "it" : "them"} over the network and fingerprint {networkFiles.length === 1 ? "it" : "them"}</span>
          </label>
          <label className="choice">
            <input type="radio" name="network-files" checked={network === "no"} aria-invalid={errors.network ? true : undefined} aria-describedby="network-files-no-note" onChange={() => setNetwork("no")} />
            <span>
              No, sign without opening {networkFiles.length === 1 ? "it" : "them"}
              <span id="network-files-no-note" className="field-note block">
                The receipt says {networkFiles.length === 1 ? "it was" : "they were"} never opened, so a change can&apos;t be noticed.
              </span>
            </span>
          </label>
          {errors.network && (
            <p id="network-files-error" className="field-error">
              {errors.network}
            </p>
          )}
        </fieldset>
      )}
      <div className="field-group">
        <label htmlFor="signer">Who is signing</label>
        <select id="signer" ref={approverRef} className="input" value={approver} onChange={(event) => setApprover(event.target.value)} aria-invalid={errors.approver ? true : undefined} aria-describedby={errors.approver ? "signer-error signer-note" : "signer-note"}>
          {signers.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {errors.approver && (
          <p id="signer-error" className="field-error">
            {errors.approver}
          </p>
        )}
        <p id="signer-note" className="field-note">
          Inkfast records the name you pick. There are no logins yet, so it can&apos;t prove who pressed the button.
        </p>
      </div>

      {windDown ? (
        <fieldset className="choice-list" data-testid="wind-down" aria-describedby={errors.choice ? "next-choice-error" : "wind-down-note"}>
          <legend>A no-go stops the pilot. Who winds it down?</legend>
          <p id="wind-down-note" className="field-note">
            That&apos;s what happens next once this is signed. The rescue report shows it with the decision.
          </p>
          <div className="form-stack">
            {ownerField}
            {actionField}
            {byField}
          </div>
          {errors.choice && (
            <p id="next-choice-error" className="field-error">
              {errors.choice} Nothing was signed.
            </p>
          )}
        </fieldset>
      ) : (
      <fieldset className="choice-list" aria-describedby={errors.choice ? "next-choice-error" : undefined}>
        <legend>What happens next?</legend>
        <label className="choice">
          <input ref={choiceRef} type="radio" name="next-choice" checked={choice === "more"} aria-invalid={errors.choice ? true : undefined} onChange={() => setChoice("more")} />
          <span>Something happens next</span>
        </label>
        {choice === "more" && (
          <div className="form-stack choice-more">
            {actionField}
            {ownerField}
            {byField}
          </div>
        )}
        <label className="choice">
          <input type="radio" name="next-choice" checked={choice === "done"} aria-labelledby="next-done-name" aria-describedby="next-done-note" aria-invalid={errors.choice ? true : undefined} onChange={() => setChoice("done")} />
          <span>
            <span id="next-done-name">Nothing next, this is finished.</span>
            <span id="next-done-note" className="field-note block">
              The receipt closes when you stamp it. It asks for no owner or date, and it can&apos;t stall.
            </span>
          </span>
        </label>
        {errors.choice && (
          <p id="next-choice-error" className="field-error">
            {errors.choice} Nothing was signed.
          </p>
        )}
      </fieldset>
      )}

      {errors.form && (
        <p className="field-error" role="alert" tabIndex={-1} ref={formError} data-testid="stamp-error">
          {errors.form} Nothing was signed.
        </p>
      )}

      <button type="submit" className="button button--primary button--stamp" data-approve>
        {test ? "Sign as a test" : "Approve and stamp"}
      </button>
      {onCancel && (
        <button type="button" className="text-button" onClick={onCancel}>
          Not now
        </button>
      )}

      <div className="approve-toggles">
        <label className="toggle">
          <input type="checkbox" role="switch" checked={sound} onChange={(event) => demo.setPref("sound", event.target.checked)} />
          <span>
            Stamp sound <span className="toggle-state" aria-hidden>{sound ? "on" : "off"}</span>
          </span>
        </label>
        {vibrates && (
          <label className="toggle">
            <input type="checkbox" role="switch" checked={haptics} onChange={(event) => demo.setPref("haptics", event.target.checked)} />
            <span>
              Stamp vibration <span className="toggle-state" aria-hidden>{haptics ? "on" : "off"}</span>
            </span>
          </label>
        )}
      </div>
    </form>
  );
}
