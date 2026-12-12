import { useId } from "react";
import { dateOnly } from "@/lib/format";
import { sealRings } from "@/lib/seal";
import type { Stamp } from "@/lib/types";

/**
 * The seal, printed in ink. A displacement filter roughens the edges, a noise mask leaves the
 * coverage uneven, and a dilated, blurred copy underneath is the halo where the ink spread.
 */
export function Seal({ stamp, landing = false, cancelled = false, test = false }: { stamp: Stamp; landing?: boolean; cancelled?: boolean; test?: boolean }) {
  const id = `seal${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const rings = sealRings(stamp.digest);
  const date = dateOnly(stamp.stamped_at);
  const outline = (
    <>
      <circle cx="80" cy="80" r="77" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <circle cx="80" cy="80" r="71.5" fill="none" stroke="currentColor" strokeWidth="1" />
      {rings.map((d, index) => (
        <path key={index} d={d} fill="none" stroke="currentColor" strokeWidth="0.75" />
      ))}
    </>
  );
  return (
    <span className="seal-wrap">
      {landing && <span className="stamp-shadow" aria-hidden />}
      {landing && <span className="ink-bloom" aria-hidden />}
      <svg
        className={`seal${landing ? " seal--landing" : ""}`}
        viewBox="0 0 160 160"
        {...(cancelled ? { "aria-hidden": true } : { role: "img", "aria-label": `Stamp: ${test ? "a test, " : ""}signed by ${stamp.mark} on ${date}` })}
        data-testid={cancelled ? "seal-cancelled" : "seal"}
      >
        <defs>
          <filter id={`${id}-bleed`} x="-8%" y="-8%" width="116%" height="116%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.9" xChannelSelector="R" yChannelSelector="G" result="rough" />
            <feMorphology in="rough" operator="dilate" radius="0.3" result="thick" />
            <feGaussianBlur in="thick" stdDeviation="0.22" />
          </filter>
          <filter id={`${id}-halo`} x="-12%" y="-12%" width="124%" height="124%">
            <feMorphology operator="dilate" radius="0.9" result="thick" />
            <feGaussianBlur in="thick" stdDeviation="1.6" />
          </filter>
          <filter id={`${id}-ink`}>
            <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves="3" seed="9" />
            <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0.9 0 0 0 0.45" />
          </filter>
          <mask id={`${id}-mask`}>
            <rect width="160" height="160" fill="white" filter={`url(#${id}-ink)`} />
          </mask>
        </defs>
        <g className="seal__halo" filter={`url(#${id}-halo)`} mask={`url(#${id}-mask)`} aria-hidden>
          {outline}
        </g>
        <g filter={`url(#${id}-bleed)`} mask={`url(#${id}-mask)`}>
          {outline}
          <circle className="seal__hub" cx="80" cy="80" r="50" stroke="currentColor" strokeWidth="1.5" />
          <text x="80" y="62" textAnchor="middle" className="seal__small">
            {test ? "Test only" : "Signed"}
          </text>
          <text x="80" y="84" textAnchor="middle" className="seal__name">
            {stamp.mark}
          </text>
          <text x="80" y="102" textAnchor="middle" className="seal__small">
            {date}
          </text>
        </g>
      </svg>
    </span>
  );
}

/**
 * A seal that no longer counts. The stamp's color belongs to a stamp that still does, so this one goes to plain ink,
 * with a bar across it that says why. A word and a shape, never color alone.
 */
export function CancelledSeal({ stamp, signer, withdrawnOn }: { stamp: Stamp; signer: string; withdrawnOn: string }) {
  return (
    <span className="void-seal" role="img" aria-label={`Stamp cancelled. ${signer} signed this on ${dateOnly(stamp.stamped_at)}, and it was withdrawn on ${dateOnly(withdrawnOn)}.`}>
      <Seal stamp={stamp} cancelled />
      <span className="void-bar" aria-hidden>
        Withdrawn
      </span>
    </span>
  );
}

/** The small seal on a stamped ticket. Decorative: the ticket's status already says it is stamped. */
export function MiniSeal({ stamp, landing = false }: { stamp: Stamp; landing?: boolean }) {
  const rings = sealRings(stamp.digest);
  const initials = stamp.mark
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <svg className={`mini-seal${landing ? " mini-seal--landing" : ""}`} viewBox="0 0 160 160" aria-hidden focusable={false} data-testid="mini-seal">
      <circle cx="80" cy="80" r="76" fill="none" stroke="currentColor" strokeWidth="6" />
      {rings.map((d, index) => (
        <path key={index} d={d} fill="none" stroke="currentColor" strokeWidth="1.2" />
      ))}
      <circle cx="80" cy="80" r="48" className="seal__hub" stroke="currentColor" strokeWidth="3" />
      <text x="80" y="92" textAnchor="middle" className="mini-seal__mark">
        {initials}
      </text>
    </svg>
  );
}
