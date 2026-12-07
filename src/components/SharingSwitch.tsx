"use client";

// Setup's switch for sharing verify links on the network. Off by default. While it's on, every screen says so.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deskPost } from "@/lib/desk-api";
import { whenWords } from "@/lib/format";
import type { ShareState } from "@/lib/types";

export function SharingSwitch({ sharing, now }: { sharing: ShareState; now: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fixed = sharing.on && sharing.how === "start";

  const flip = async (on: boolean) => {
    setBusy(true);
    setError("");
    const reply = await deskPost("/api/desk/share", { on });
    setBusy(false);
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    router.refresh();
  };

  const status = !sharing.on
    ? "Off. A verify link opens only on this computer."
    : sharing.how === "start"
      ? `On, because Inkfast was started with --share. Verify links open for anyone on your network at ${sharing.url}. It stays on until Inkfast is closed.`
      : `On since ${whenWords(sharing.since, now)}. Verify links open for anyone on your network at ${sharing.url}. It turns off when you switch it off or close Inkfast.`;

  return (
    <section className="paper" aria-labelledby="sharing-title">
      <h2 className="paper-title" id="sharing-title">
        Share verify links on your network?
      </h2>
      <p className="setup-policy-why">
        A verify link lets someone check a receipt for themselves. With sharing on, anyone who can reach this computer on your network can open one, which may include guest Wi-Fi. Only verify pages get through: nobody can see the rest of your desk, change anything or sign.
      </p>
      <label className="toggle">
        <input type="checkbox" role="switch" data-sharing-toggle checked={sharing.on} disabled={busy || fixed} aria-describedby="sharing-status" onChange={(event) => void flip(event.target.checked)} />
        <span>
          Share verify links <span className="toggle-state" aria-hidden>{sharing.on ? "on" : "off"}</span>
        </span>
      </label>
      <p id="sharing-status" className="field-note" role="status" data-testid="sharing-status">
        {status}
      </p>
      {error && (
        <p className="field-error" data-testid="sharing-error">
          {error}
        </p>
      )}
    </section>
  );
}
