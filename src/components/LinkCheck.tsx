"use client";

// "Check this link now", beside a source's web link on the desk. Inkfast never fetches a link by itself: only
// this button does, once, and it says first that it's going online.
import { useState } from "react";
import { deskPost } from "@/lib/desk-api";

export function LinkCheck({ id, source, url }: { id: string; source: number; url: string }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  })();
  const check = async () => {
    setBusy(true);
    const reply = await deskPost<{ words: string }>(`/api/desk/receipts/${id}/check-link`, { source });
    setBusy(false);
    setSaid(reply.ok ? reply.data.words : reply.error);
  };
  return (
    <span className="link-check">
      <button type="button" className="text-button" disabled={busy} onClick={() => void check()} aria-describedby={`link-check-${source}`}>
        Check this link now
      </button>
      {!said && (
        <span id={`link-check-${source}`} className="field-note block">
          Pressing it goes online to {host}, once. Nothing else on this desk does.
        </span>
      )}
      <span role="status" className="field-note block" data-testid="link-check-result">
        {busy ? `Fetching ${host} now.` : said}
      </span>
    </span>
  );
}
