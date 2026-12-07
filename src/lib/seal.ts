// The seal's rings are drawn from the receipt's digest, so no two stamps look alike.
// Values are rounded so the server and the browser draw exactly the same path.

const round = (value: number) => Number(value.toFixed(2));

function wave(base: number, amplitude: number, petals: number, phase: number) {
  const steps = 240;
  const points: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const radius = base + amplitude * Math.sin(petals * angle + phase);
    points.push(`${round(80 + radius * Math.cos(angle))} ${round(80 + radius * Math.sin(angle))}`);
  }
  return `M${points.join("L")}Z`;
}

export function sealRings(digest: string, base = 59): string[] {
  const byte = (index: number) => parseInt(digest.slice(index * 2, index * 2 + 2), 16) || 0;
  return [0, 1, 2].map((ring) => {
    const petals = 11 + (byte(ring * 3) % 13);
    const amplitude = 2.5 + (byte(ring * 3 + 1) % 40) / 10;
    const phase = (byte(ring * 3 + 2) / 255) * Math.PI * 2;
    return wave(base, amplitude, petals, phase);
  });
}
