import { sealRings } from "@/lib/seal";

/**
 * The watermark a verify visitor sees when they hold the receipt to the light. It is drawn from the
 * same tamper fingerprint as the seal's rings, so the two are the same shapes at two sizes. It is
 * decorative: the fingerprint itself is printed as text under the stamp.
 */
export function Watermark({ digest }: { digest: string }) {
  const rings = sealRings(digest, 46);
  const groups = `${digest.slice(0, 4)} ${digest.slice(4, 8)} ${digest.slice(8, 12)} ${digest.slice(12, 16)} ${digest.slice(16, 20)} ${digest.slice(20, 24)}`.toUpperCase();
  const cells: { x: number; y: number }[] = [];
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 3; col += 1) cells.push({ x: 70 + col * 150 + (row % 2) * 75, y: 90 + row * 150 });
  }
  return (
    <svg className="watermark" viewBox="0 0 440 760" preserveAspectRatio="xMidYMid slice" aria-hidden focusable={false} data-testid="watermark">
      {cells.map((cell, index) => (
        <g key={index} transform={`translate(${cell.x - 80}, ${cell.y - 80}) scale(1.25)`}>
          {rings.map((d, ring) => (
            <path key={ring} d={d} fill="none" stroke="currentColor" strokeWidth="0.55" />
          ))}
        </g>
      ))}
      {Array.from({ length: 7 }, (_, row) => (
        <text key={row} transform={`translate(${-40 + (row % 2) * 60}, ${60 + row * 110}) rotate(-18)`}>
          {groups} · {groups} · {groups}
        </text>
      ))}
    </svg>
  );
}
