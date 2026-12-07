"use client";

import { useState } from "react";
import { demo, useDemo } from "./demo-store";

/**
 * A "who is doing this" box. It starts on the last person picked on this computer, if they're still on the
 * list, and otherwise on the usual default. Picking someone is remembered for the next box. It only saves a
 * click: the name that's recorded is always the one showing when the button is pressed.
 */
export function useWho(names: string[], fallback: string): [string, (name: string) => void] {
  const remembered = useDemo().who;
  const [picked, setPicked] = useState<string | null>(null);
  const who = picked ?? (remembered && names.includes(remembered) ? remembered : fallback);
  const choose = (name: string) => {
    setPicked(name);
    demo.setWho(name);
  };
  return [who, choose];
}
