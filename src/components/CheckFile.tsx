"use client";

// "Check a file", on a verify page: drop in the stamped PDF you were sent, and this says whether it's the very file
// that was stamped for this receipt. The file never leaves the visitor's browser: it's read and fingerprinted here.
import { useState } from "react";
import { sha256Hex } from "@/lib/sha256";
import { CheckedShape, FailedShape } from "./Marks";

type Props = { id: string; digest: string; copies: string[]; companyName: string };

export function CheckFile({ id, digest, copies, companyName }: Props) {
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null);
  const [over, setOver] = useState(false);

  const check = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = sha256Hex(bytes);
    // The stamp's own record of which receipt it belongs to, from the PDF's document information.
    const text = new TextDecoder("latin1").decode(bytes);
    const stampedId = text.match(/\/ReceiptsId \((r-[a-z0-9]+)\)/)?.[1];
    const stampedPrint = text.match(/\/ReceiptsFingerprint \(([a-f0-9]{64})\)/)?.[1];
    const offline = "Nothing was uploaded: the check ran in this browser.";
    if (copies.includes(sha)) setSaid({ ok: true, words: `This file matches this receipt. It's the PDF ${companyName} stamped, unchanged. ${offline}` });
    else if (stampedId === id && stampedPrint === digest) setSaid({ ok: false, words: `This file was changed after it was stamped. It carries this receipt's stamp, but it isn't the file that was stamped. Ask ${companyName} for the original. ${offline}` });
    else if (stampedId && stampedId !== id) setSaid({ ok: false, words: `This file was stamped for a different receipt, ${stampedId.toUpperCase()}. Open that receipt's verify link to check it. ${offline}` });
    else setSaid({ ok: false, words: `This file doesn't carry an Inkfast stamp for this receipt, so it can't be matched to it. ${offline}` });
  };

  return (
    <section className="check-file" aria-labelledby="check-file-title">
      <h2 id="check-file-title" className="rail-label">
        Check a file
      </h2>
      <p className="field-note">If you were sent a PDF stamped with this receipt, drop it here, or choose it. This says whether it&apos;s the very file that was stamped.</p>
      <label
        className={`form-drop${over ? " form-drop--over" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void check(event.dataTransfer.files[0]);
        }}
      >
        <span className="text-button">Choose a PDF to check</span>
        <input type="file" accept="application/pdf,.pdf" className="sr-only" data-testid="check-file-input" onChange={(event) => void check(event.target.files?.[0])} />
      </label>
      <p role="status" className={said ? `gap-note alert-line ${said.ok ? "field-main" : "field-error"}` : "field-note"} data-testid="check-file-result">
        {said && (said.ok ? <CheckedShape checked /> : <FailedShape />)}
        <span>{said ? `${said.ok ? "Matches." : "Doesn't match."} ${said.words}` : ""}</span>
      </p>
    </section>
  );
}
