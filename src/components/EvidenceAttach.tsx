"use client";

// Attach evidence to a check on open work: a file, kept on the desk by its fingerprint. A check an AI agent claimed
// then reads as verified. Signed work doesn't change, so this only appears while the receipt is open.
// Evidence is private unless the person attaching it says otherwise: a verify link then says only that it's attached.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deskPost } from "@/lib/desk-api";

export function EvidenceAttach({ id, check, people }: { id: string; check: number; people: string[] }) {
  const router = useRouter();
  const [by, setBy] = useState(people[0] ?? "");
  const [shown, setShown] = useState(false);
  const [said, setSaid] = useState("");
  const [open, setOpen] = useState(false);
  const attach = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const reply = await deskPost(`/api/desk/receipts/${id}/evidence`, { check, name: file.name, base64: btoa(binary), by, private: !shown });
    setSaid(reply.ok ? `${file.name} is attached.${shown ? " Anyone with the verify link can see its name." : " It's private."}` : reply.error);
    setOpen(false);
    if (reply.ok) router.refresh();
  };
  if (!open)
    return (
      <span className="evidence-attach block">
        <button type="button" className="text-button" onClick={() => setOpen(true)}>
          Attach evidence
        </button>
        <span role="status" className="block">
          {said}
        </span>
      </span>
    );
  return (
    <span className="evidence-attach block">
      <label className="field-group--small">
        <span className="sr-only">Who is attaching evidence</span>
        <select className="input" value={by} onChange={(event) => setBy(event.target.value)} aria-label="Who is attaching evidence">
          {people.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>{" "}
      <label className="text-button file-button">
        Choose the file
        <input type="file" className="sr-only" onChange={(event) => void attach(event.target.files?.[0])} />
      </label>
      <label className="block evidence-shown">
        <input type="checkbox" checked={shown} onChange={(event) => setShown(event.target.checked)} /> Let anyone with the verify link see its name
      </label>
      <span className="block field-note">Left unticked, the verify link only says evidence is attached.</span>
      <span role="status" className="block">
        {said}
      </span>
    </span>
  );
}

/**
 * Makes one piece of evidence public on the verify link, or private again. Only the person who attached it can, so
 * this acts as them. Open work only: once signed, the choice is sealed with everything else.
 */
export function EvidencePrivacy({ id, check, piece, checkName, by, hidden }: { id: string; check: number; piece: number; checkName: string; by: string; hidden: boolean }) {
  const router = useRouter();
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const change = async () => {
    setBusy(true);
    const reply = await deskPost(`/api/desk/receipts/${id}/evidence/privacy`, { check, piece, private: !hidden, by });
    setBusy(false);
    setSaid(reply.ok ? (hidden ? "It's public now." : "It's private again.") : reply.error);
    if (reply.ok) router.refresh();
  };
  return (
    <span className="evidence-privacy block">
      <button type="button" className="text-button" disabled={busy} onClick={() => void change()} aria-label={`${hidden ? "Make it public" : "Make it private"}: evidence on ${checkName}, as ${by}, who attached it`}>
        {hidden ? "Make it public" : "Make it private"}
      </button>{" "}
      <span className="field-note">Only {by}, who attached it, decides this.</span>
      <span role="status" className="block">
        {said}
      </span>
    </span>
  );
}
