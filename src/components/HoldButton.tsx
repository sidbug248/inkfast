"use client";

import { fingerprint } from "@/lib/format";

type Props = {
  lit: boolean;
  onChange: (lit: boolean) => void;
  digest: string;
};

/**
 * Hold it to the light. Press and hold with a mouse or finger; Enter or Space toggles, so nobody
 * has to keep a key down. On a phone the button refuses the long-press selection menu, so holding
 * it does what it says.
 */
export function HoldButton({ lit, onChange, digest }: Props) {
  return (
    <div className="hold-row">
      <button
        type="button"
        className="button button--hold"
        aria-pressed={lit}
        data-testid="hold"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          onChange(true);
        }}
        onPointerUp={() => onChange(false)}
        onPointerCancel={() => onChange(false)}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onChange(!lit);
          }
        }}
      >
        Hold it to the light
      </button>
      <p className={`hold-note${lit ? " hold-note--on" : ""}`} aria-hidden>
        {lit ? "The watermark is drawn from the stamp's fingerprint." : "Press and hold. Enter toggles."}
      </p>
      <p role="status" className="sr-only" data-testid="hold-status">
        {lit ? `Watermark shown. It is drawn from the same fingerprint as the stamp: ${fingerprint(digest)}.` : ""}
      </p>
    </div>
  );
}
