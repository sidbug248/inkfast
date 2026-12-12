"use client";

import { useEffect, useRef, useState } from "react";
import { compact } from "@/lib/format";

/**
 * A number that counts up to its value, like a till totting up. The real number is always the text, so screen
 * readers, copy and find all get it at once; the rolling digits are drawn over it and hidden from assistive tech.
 * With reduced motion, the number is just there.
 */
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState<number | null>(value > 0 ? 0 : null);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    if (start === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = value;
      setShown(null);
      return;
    }
    const began = performance.now();
    const length = 700;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - began) / length);
      if (t >= 1) {
        from.current = value;
        setShown(null);
        return;
      }
      setShown(Math.round(start + (value - start) * (1 - Math.pow(1 - t, 3))));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      from.current = value;
    };
  }, [value]);
  return (
    <span className="count-up" data-shown={shown === null ? undefined : compact(shown)}>
      <span className="count-up__n">{compact(value)}</span>
    </span>
  );
}
