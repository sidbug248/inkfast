"use client";

// Receipts that travel with the work: stamp a signed receipt onto a PDF, or copy a line for an email or a badge for
// a document. Each carries the verify link, and says plainly who that link will open for.
import { useState } from "react";
import { deskPost } from "@/lib/desk-api";

type Props = { id: string; title: string; signer: string; signedOn: string; link: string; shared: boolean; companyName: string };

function CopyText({ label, text, testId }: { label: string; text: string; testId: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied.");
    } catch {
      setSaid("Couldn't reach the clipboard. Select the text above and copy it.");
    }
  };
  return (
    <div className="field-group" data-testid={testId}>
      <p className="rail-label">{label}</p>
      <pre className="travel-snippet">{text}</pre>
      <button type="button" className="text-button" onClick={() => void copy()}>
        Copy the {label.toLowerCase()}
      </button>
      <p role="status" className="field-note">
        {said}
      </p>
    </div>
  );
}

export function TravelPanel({ id, title, signer, signedOn, link, shared, companyName }: Props) {
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<{ url: string; name: string } | null>(null);
  const [error, setError] = useState("");
  // With sharing off, a stamp's link only opens on this computer. Stamping then is a choice made on purpose.
  const [anyway, setAnyway] = useState(false);
  const canStamp = shared || anyway;

  const stamp = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    setReady(null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const reply = await deskPost<{ base64: string; name: string }>(`/api/desk/receipts/${id}/stamp-pdf`, { name: file.name, base64: btoa(binary) });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    const raw = atob(reply.data.base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    setReady({ url: URL.createObjectURL(new Blob([out], { type: "application/pdf" })), name: reply.data.name });
  };

  const footer = `${title}: signed with Inkfast by ${signer} on ${signedOn}. Check it: ${link}`;
  const badge = `[Signed with Inkfast: ${signer}, ${signedOn}](${link})`;

  return (
    <section className="travel" aria-labelledby={`travel-${id}`} data-testid="travel-panel">
      <h3 id={`travel-${id}`} className="rail-label">
        Take it with the work
      </h3>
      {shared ? (
        <p className="field-note" data-testid="travel-link-note">
          The QR code and the link open {link}, which anyone on your network can reach.
        </p>
      ) : (
        <div className="gap-note alert-line" data-testid="travel-link-note">
          <span>
            <strong>Nobody else can open this link yet.</strong> The QR code and the link would open {link}, which only works on this computer. Turn on sharing in Setup first, or host Inkfast, before you send a stamped file.
          </span>
        </div>
      )}
      <p className="field-note" data-testid="travel-outside-note">
        People outside your office can't open this link or its QR code: it points at this computer, or at the share door on your network, over plain HTTP. Verify links hosted on the web aren't built yet.
      </p>
      {!shared && (
        <label className="choice">
          <input type="checkbox" checked={anyway} onChange={(event) => setAnyway(event.target.checked)} />
          <span>Stamp anyway, for my own records</span>
        </label>
      )}
      <label className={`text-button file-button${canStamp ? "" : " is-disabled"}`}>
        Stamp a PDF
        <input type="file" accept="application/pdf,.pdf" className="sr-only" aria-label={`Choose a PDF to stamp with ${title}`} disabled={busy || !canStamp} onChange={(event) => void stamp(event.target.files?.[0])} />
      </label>
      <p className="field-note">The stamp is added below the last page, in space of its own, so nothing on the page is covered. Your file isn&apos;t kept on the desk. Only the stamped copy&apos;s fingerprint is, so a copy can be checked later.</p>
      <p role="status" className="field-main" data-testid="travel-status">
        {busy ? "Stamping it now." : ready ? `Stamped. ${ready.name} is ready.` : ""}
      </p>
      {ready && (
        <p>
          <a className="button" href={ready.url} download={ready.name} data-testid="travel-download">
            Download the stamped PDF
          </a>
        </p>
      )}
      {error && <p className="field-error">{error}</p>}
      <CopyText label="Email footer" text={footer} testId="travel-footer" />
      <CopyText label="Badge for documents and wikis (Markdown)" text={badge} testId="travel-badge" />
      <p className="field-note">Both carry {companyName}&apos;s verify link, so whoever reads them can check the receipt for themselves.</p>
    </section>
  );
}
