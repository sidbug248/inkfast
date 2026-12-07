"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { deskPost } from "@/lib/desk-api";
import type { ShareState } from "@/lib/types";
import { AgentsPanel, type AgentListing } from "./AgentsPanel";
import { SharingSwitch } from "./SharingSwitch";
import { countWord, dateOnly, listOf, plural, sentences, whenWords } from "@/lib/format";
import type { Preset } from "@/lib/types";
import { PolicyChooser, usePolicyChoice, type OpenWork } from "./PolicyChooser";

type Person = { name: string; role: string | null; can_sign: boolean };
type Gone = { name: string; role: string | null; left_at: string; open_work: number; rescue_weeks: number };
type Backup = { name: string; size: number; at: string; beforeRestore: boolean };
type Props = {
  company: { name: string; time_zone: string };
  /** False until someone has named the company. */
  companySet: boolean;
  people: Person[];
  /** People marked as no longer here. They stay on everything that names them. */
  gone: Gone[];
  sample: boolean;
  backups: Backup[];
  now: string;
  noReceipts: boolean;
  activePolicy: Preset["id"];
  openWork: OpenWork[];
  /** Whether verify links are open on the network right now. */
  sharing: ShareState;
  /** AI agents that have filed on this desk. None on Larkmoor. */
  agents?: AgentListing[];
};

const sizeWords = (bytes: number) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

const zoneWords = (zone: string) => zone.replace(/_/g, " ").replace(/\//g, " / ");

const sentenceStart = (words: string) => words[0].toUpperCase() + words.slice(1);

export function SetupScreen({ company, companySet, people, gone, sample, backups, now, noReceipts, activePolicy, openWork, sharing, agents = [] }: Props) {
  const router = useRouter();
  const policy = usePolicyChoice(activePolicy, openWork);
  const search = useSearchParams();
  const first = search.get("first") === "1";
  // Sent here from a go or no-go that needs a second approver: say what to do, and lead back to it.
  const back = /^r-[a-z0-9]+$/.test(search.get("back") ?? "") ? (search.get("back") as string) : null;
  const [signerNote, setSignerNote] = useState("");
  const [name, setName] = useState(companySet || sample ? company.name : "");
  const [zone, setZone] = useState(company.time_zone);
  const [zones, setZones] = useState<string[]>([company.time_zone]);
  const [companyError, setCompanyError] = useState("");
  const [companyStatus, setCompanyStatus] = useState("");
  const [adding, setAdding] = useState(people.length === 0);
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newSigner, setNewSigner] = useState(people.every((p) => !p.can_sign));
  const [personError, setPersonError] = useState("");
  // One small form at a time under the list: fixing a name or role, or marking someone as no longer here.
  const [editing, setEditing] = useState<{ name: string; mode: "change" | "leave" } | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editError, setEditError] = useState("");
  const editField = useRef<HTMLInputElement>(null);
  const leaveButton = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState("");
  const [restoredTo, setRestoredTo] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const askRef = useRef<HTMLParagraphElement>(null);
  const companyField = useRef<HTMLInputElement>(null);
  const personField = useRef<HTMLInputElement>(null);

  // Guess the time zone from this computer, the first time through. It stays one choice away.
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!companySet && !sample && here) setZone(here);
    setZones([...new Set([company.time_zone, here, ...Intl.supportedValuesOf("timeZone")])].filter(Boolean));
  }, [company.time_zone, companySet, sample]);

  useEffect(() => {
    if (confirming) askRef.current?.focus();
  }, [confirming]);

  useEffect(() => {
    if (restoredTo) statusRef.current?.focus();
  }, [restoredTo]);

  const signers = people.filter((person) => person.can_sign).length;
  const ready = (companySet || sample) && signers > 0;
  const latest = backups.find((backup) => !backup.beforeRestore) ?? backups[0];

  const answer = sample
    ? "This is the sample desk."
    : restoredTo
      ? `Yes. Restored to ${restoredTo}.`
      : !ready
        ? "Not yet. Nobody can sign yet."
        : latest
          ? `Yes. Backed up ${whenWords(latest.at, now)}.`
          : "Not yet. It hasn't been backed up.";
  const policyWords = `Your policy is ${policy.active.name}`;
  const detail = sample
    ? sentences("Larkmoor can be rebuilt any time, so it isn't backed up", policyWords)
    : !ready
      ? "Add your company's name and at least one named approver."
      : sentences(`${signers} named ${plural(signers, "approver", "approvers")}`, policyWords, latest ? "The last 10 backups are kept in this folder" : "Backing up takes a moment");

  const saveCompany = async (event: React.FormEvent) => {
    event.preventDefault();
    const reply = await deskPost("/api/desk/setup", { company: { name, time_zone: zone } });
    if (!reply.ok) {
      setCompanyStatus("");
      setCompanyError(reply.fields.name ?? reply.fields.time_zone ?? reply.error);
      companyField.current?.focus();
      return;
    }
    setCompanyError("");
    setCompanyStatus("Saved.");
    router.refresh();
  };

  const addPerson = async (event: React.FormEvent) => {
    event.preventDefault();
    const reply = await deskPost("/api/desk/setup", { person: { name: newName, role: newRole, can_sign: newSigner } });
    if (!reply.ok) {
      setPersonError(reply.fields.name ?? reply.error);
      personField.current?.focus();
      return;
    }
    setPersonError("");
    setCompanyStatus(`${newName.trim()} is on this desk.`);
    setNewName("");
    setNewRole("");
    setNewSigner(false);
    personField.current?.focus();
    router.refresh();
  };

  const toggleSigner = async (person: Person, canSign: boolean) => {
    const reply = await deskPost("/api/desk/setup", { person: { name: person.name, role: person.role ?? "", can_sign: canSign } });
    if (reply.ok) {
      setSignerNote(canSign ? `${person.name} is a named approver now.` : `${person.name} isn't a named approver any more.`);
      router.refresh();
    } else setPersonError(reply.error);
  };

  const startChange = (person: Person) => {
    setEditing({ name: person.name, mode: "change" });
    setCompanyStatus("");
    setEditName(person.name);
    setEditRole(person.role ?? "");
    setEditError("");
    window.setTimeout(() => editField.current?.focus(), 0);
  };

  const startLeave = (person: Person) => {
    setEditing({ name: person.name, mode: "leave" });
    setCompanyStatus("");
    setEditError("");
    window.setTimeout(() => leaveButton.current?.focus(), 0);
  };

  const saveChange = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const reply = await deskPost<{ followed?: number }>("/api/desk/setup", { change: { name: editing.name, new_name: editName, role: editRole } });
    if (!reply.ok) {
      setEditError(`Nothing was saved. ${reply.fields.new_name ?? reply.error}`);
      editField.current?.focus();
      return;
    }
    const followed = reply.data.followed ?? 0;
    const alsoOn = followed ? ` ${followed === 1 ? "The one unsigned receipt that names them has" : `The ${countWord(followed)} unsigned receipts that name them have`} the new name too.` : "";
    setCompanyStatus(editName.trim() && editName.trim() !== editing.name ? `${editing.name} is now ${editName.trim()}.${alsoOn}` : `Saved ${editing.name}.`);
    setEditing(null);
    router.refresh();
  };

  const setHere = async (name: string, here: boolean) => {
    const reply = await deskPost("/api/desk/setup", { here: { name, here } });
    if (!reply.ok) {
      setEditError(reply.error);
      return;
    }
    setEditError("");
    setEditing(null);
    setCompanyStatus(here ? `${name} is back on this desk.` : `${name} is marked as no longer here. Nothing they made or signed has changed.`);
    router.refresh();
  };

  const backUp = async () => {
    const reply = await deskPost<Backup>("/api/desk/backup");
    setRestoredTo(null);
    if (!reply.ok) {
      setStatus("");
      setFailed(`${reply.error} Your desk is as it was.`);
      return;
    }
    setFailed("");
    setStatus(`Backed up. ${reply.data.name} is in desk-data/backups.`);
    router.refresh();
  };

  const restore = async (backup: Backup) => {
    const reply = await deskPost<{ safetyCopy: string; stamps: { total: number; matching: number }; undone: string[] }>("/api/desk/backup/restore", { name: backup.name });
    setConfirming(null);
    if (!reply.ok) {
      setStatus("");
      setFailed(`${reply.error} Your desk is as it was.`);
      return;
    }
    const { total, matching } = reply.data.stamps;
    const { undone } = reply.data;
    const undoneWords = undone.length ? ` ${undone.length === 1 ? "One withdrawal" : `${undone.length} withdrawals`} came undone: ${undone.join(", ")}. ${undone.length === 1 ? "Its link says" : "Their links say"} Yes again until you withdraw ${undone.length === 1 ? "it" : "them"} again.` : "";
    setFailed("");
    setStatus(
      (total === 0
        ? "Your desk is back. How it looked a moment ago is saved, in case you want it back."
        : matching === total
          ? `Your desk is back. Every stamp rechecked, and ${total === 1 ? "it still matches" : `all ${total} still match`}. How it looked a moment ago is saved, in case you want it back.`
          : `Your desk is back, but ${total - matching} of ${total} stamps don't match what was signed. How it looked a moment ago is saved, in case you want it back.`) + undoneWords,
    );
    setRestoredTo(whenWords(backup.at, now));
    router.refresh();
  };

  return (
    <div className="setup">
      <section className="home-verdict" aria-labelledby="answer">
        <div>
          <p className="question">Is this desk ready, and is it safe?</p>
          <h1 id="answer" className="answer answer--long">
            {answer}
          </h1>
        </div>
        <p className="home-detail">{detail}</p>
        {!sample && ready && (
          <div className="action-row">
            <button type="button" className={`button${noReceipts ? "" : " button--primary"}`} onClick={backUp}>
              Back up desk
            </button>
            {noReceipts && (
              <Link className="button button--primary" href="/receipts/new">
                Make your first receipt
              </Link>
            )}
          </div>
        )}
        <p role="status" className="field-main" tabIndex={-1} ref={statusRef} data-testid="setup-status">
          {status}
        </p>
        {failed && (
          <p className="field-error" role="alert">
            {failed}
          </p>
        )}
        {!sample && <p className="field-note">A backup lives on this computer. To protect against losing the computer, copy the file somewhere else too. Only Larkmoor, the made-up sample company, is never backed up, because it can be rebuilt any time.</p>}
      </section>

      <div className="form-stack setup-side">
        <section className="paper" aria-labelledby="people-title">
          <h2 className="paper-title" id="people-title">
            Who&apos;s on this desk
          </h2>
          {back && (
            <div className="rescue-next" data-testid="setup-back">
              <p className="field-main">To sign the go or no-go, someone other than the person who wrote it needs to be a named approver.</p>
              <p>Turn on Named approver for them in the list below, then go back to the decision.</p>
              <p>
                <Link href={`/receipts/${back}`}>Back to the go or no-go</Link>
              </p>
            </div>
          )}
          <form className="form-stack" onSubmit={saveCompany} noValidate>
            <div className="form-inline">
              <div className="field-group field-group--small">
                <label htmlFor="setup-company">Company name</label>
                <input id="setup-company" ref={companyField} className="input" value={name} autoFocus={first && !name} onChange={(event) => setName(event.target.value)} aria-invalid={companyError ? true : undefined} aria-describedby={companyError ? "setup-company-error" : undefined} />
                {companyError && (
                  <p id="setup-company-error" className="field-error">
                    {companyError}
                  </p>
                )}
              </div>
              <div className="field-group field-group--small">
                <label htmlFor="setup-zone">Time zone</label>
                <select id="setup-zone" className="input" value={zone} onChange={(event) => setZone(event.target.value)}>
                  {zones.map((value) => (
                    <option key={value} value={value}>
                      {zoneWords(value)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <button type="submit" className="button">
                Save company
              </button>
            </div>
          </form>
          {people.length > 0 && (
            <div className="table-scroll">
              <table className="rule-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Role</th>
                    <th scope="col">Named approver</th>
                    {!sample && <th scope="col">Change</th>}
                  </tr>
                </thead>
                <tbody>
                  {people.map((person) => (
                    <tr key={person.name}>
                      <th scope="row">{person.name}</th>
                      <td>{person.role}</td>
                      <td>
                        <label className="toggle">
                          <input type="checkbox" role="switch" checked={person.can_sign} aria-label={`${person.name} is a named approver`} onChange={(event) => toggleSigner(person, event.target.checked)} />
                          <span className="toggle-state" aria-hidden>
                            {person.can_sign ? "Yes" : "No"}
                          </span>
                        </label>
                      </td>
                      {!sample && (
                        <td>
                          <span className="action-row">
                            <button type="button" className="text-button" onClick={() => startChange(person)}>
                              Fix name or role<span className="sr-only"> of {person.name}</span>
                            </button>
                            <button type="button" className="text-button" aria-label={`No longer here: ${person.name}`} onClick={() => startLeave(person)}>
                              No longer here
                            </button>
                          </span>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p role="status" className="field-main" data-testid="signer-note">
                {signerNote}
              </p>
            </div>
          )}
          {editing?.mode === "change" && (
            <form className="form-stack setup-add" onSubmit={saveChange} noValidate data-testid="person-change">
              <p className="field-main">Fix the name or role of {editing.name}</p>
              <div className="form-inline">
                <div className="field-group field-group--small">
                  <label htmlFor="edit-person">Name</label>
                  <input id="edit-person" ref={editField} className="input" value={editName} maxLength={120} onChange={(event) => setEditName(event.target.value)} aria-invalid={editError ? true : undefined} aria-describedby={editError ? "edit-person-error" : "edit-person-note"} />
                </div>
                <div className="field-group field-group--small">
                  <label htmlFor="edit-role">Role</label>
                  <input id="edit-role" className="input" value={editRole} onChange={(event) => setEditRole(event.target.value)} />
                </div>
              </div>
              <p id="edit-person-note" className="field-note">
                A name can be fixed while only unsigned work names it, and that work takes the fixed name too. Once something signed, withdrawn or rescued names it, the record keeps the name as it was written. A role can always change, and what was already signed keeps the role it was signed with.
              </p>
              {editError && (
                <p id="edit-person-error" className="field-error">
                  {editError}
                </p>
              )}
              <div className="action-row">
                <button type="submit" className="button">
                  Save
                </button>
                <button type="button" className="text-button" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {editing?.mode === "leave" && (
            <div className="form-stack setup-add" data-testid="person-leave">
              <p className="field-main">Mark {editing.name} as no longer here?</p>
              <p>They won&apos;t be offered for new work, ownership or signatures. Nothing is deleted: everything they made, signed or own stays exactly as it is, and you can bring them back.</p>
              {editError && (
                <p className="field-error" role="alert">
                  {editError}
                </p>
              )}
              <div className="action-row">
                <button type="button" className="button" ref={leaveButton} onClick={() => void setHere(editing.name, false)}>
                  Mark as no longer here
                </button>
                <button type="button" className="text-button" onClick={() => setEditing(null)}>
                  Keep them
                </button>
              </div>
            </div>
          )}
          {gone.length > 0 && (
            <div className="setup-add" data-testid="people-gone">
              <h3 className="rescue-sub">No longer here</h3>
              <ul className="form-stack">
                {gone.map((person) => {
                  const owns = listOf(person.open_work > 0 && `${person.open_work} open ${plural(person.open_work, "piece", "pieces")} of work`, person.rescue_weeks > 0 && `${person.rescue_weeks} ${plural(person.rescue_weeks, "rescue week", "rescue weeks")}`);
                  return (
                    <li key={person.name} className="form-row">
                      <p>
                        <span className="field-main">{person.name}</span>
                        {person.role ? `, ${person.role}` : ""}. Since {dateOnly(person.left_at)}. Still named on everything they made or signed.
                      </p>
                      {owns && <p className="field-note">Still the owner of {owns}. Give {plural(person.open_work + person.rescue_weeks, "it", "those")} to someone who is here.</p>}
                      <div>
                        <button type="button" className="text-button" onClick={() => void setHere(person.name, true)}>
                          Bring back<span className="sr-only"> {person.name}</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {adding ? (
            <form className="form-stack setup-add" onSubmit={addPerson} noValidate>
              <div className="form-inline">
                <div className="field-group field-group--small">
                  <label htmlFor="setup-person">Name</label>
                  <input id="setup-person" ref={personField} className="input" value={newName} onChange={(event) => setNewName(event.target.value)} aria-invalid={personError ? true : undefined} aria-describedby={personError ? "setup-person-error" : undefined} />
                </div>
                <div className="field-group field-group--small">
                  <label htmlFor="setup-role">Role</label>
                  <input id="setup-role" className="input" value={newRole} onChange={(event) => setNewRole(event.target.value)} />
                </div>
              </div>
              {personError && (
                <p id="setup-person-error" className="field-error">
                  {personError}
                </p>
              )}
              <label className="toggle">
                <input type="checkbox" role="switch" checked={newSigner} onChange={(event) => setNewSigner(event.target.checked)} />
                <span>
                  Named approver <span className="toggle-state" aria-hidden>{newSigner ? "on" : "off"}</span>
                </span>
              </label>
              <div>
                <button type="submit" className="button">
                  Add to this desk
                </button>
              </div>
            </form>
          ) : (
            <p className="setup-add">
              <button type="button" className="text-button" onClick={() => setAdding(true)}>
                Add someone
              </button>
            </p>
          )}
          <p role="status" className="field-note">
            {companyStatus}
          </p>
        </section>

        <section className="paper" aria-labelledby="policy-title">
          <h2 className="paper-title" id="policy-title">
            How much checking does your work need?
          </h2>
          <p className="setup-policy-why">Policy sets every risk tier. No AI tool can change a tier, or lower its own.</p>
          <PolicyChooser policy={policy} resultLevel={3} />
          <p className="setup-add">
            <Link href="/policy">See exactly what each one asks for</Link>
          </p>
        </section>

        <SharingSwitch sharing={sharing} now={now} />
        {!sample && <AgentsPanel agents={agents} now={now} />}

        {!sample && (
          <section className="paper" aria-labelledby="backups-title">
            <h2 className="paper-title" id="backups-title">
              Backups
            </h2>
            {backups.length === 0 ? (
              <p className="muted">No backups yet.</p>
            ) : (
              <>
                {backups.map((backup) => {
                  const when = whenWords(backup.at, now);
                  return (
                    <div className="backup-row" key={backup.name} data-backup={backup.name}>
                      <div>
                        <span className="field-main">
                          {sentenceStart(when)}
                          {backup.beforeRestore ? ", just before a restore" : ""}
                        </span>
                        <p className="field-note figure-note">
                          {backup.name}, {sizeWords(backup.size)}
                        </p>
                      </div>
                      <button type="button" className="text-button" aria-label={`Restore the backup from ${when}`} onClick={() => setConfirming(backup.name)}>
                        Restore
                      </button>
                      {confirming === backup.name && (
                        <div className="backup-confirm">
                          <p className="field-main" tabIndex={-1} ref={askRef}>
                            Put your desk back as it was {when}?
                          </p>
                          <p>Anything saved or signed since then leaves the desk, and a signed receipt withdrawn since then says Yes again until you withdraw it again. Inkfast saves how it looks right now first, so you can undo this.</p>
                          <div className="action-row">
                            <button type="button" className="button button--primary" onClick={() => restore(backup)}>
                              Restore this backup
                            </button>
                            <button type="button" className="button" onClick={() => setConfirming(null)}>
                              Keep things as they are
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                <p className="field-note backup-count">{backups.length} of the last 10 kept. Older ones are removed when a new one is made.</p>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
