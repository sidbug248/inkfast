"use client";

import { useCallback, useEffect, useState } from "react";
import { hasPrinted, markPrinted } from "./print-once";
import { playPrintSound, prepareAudio } from "./stamp-feedback";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Prints a receipt the first time this browser opens it. On a full page load the head script has
 * already started the feed from the stylesheet; on a client-side navigation this hook starts it.
 * Either way the receipt is in the page from the first moment. Only its paint is delayed.
 */
export function usePrintOnce(id: string, sound: boolean) {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.print === "pending") {
      // The head script started this print. Sound can only follow a click, so a fresh load stays quiet.
      if (sound) {
        const audio = prepareAudio();
        if (audio && audio.state === "running") playPrintSound(audio);
        else audio?.close();
      }
      return;
    }
    if (hasPrinted(id)) return;
    markPrinted(id);
    if (prefersReducedMotion()) return;
    setPrinting(true);
    if (sound) {
      const audio = prepareAudio();
      if (audio) playPrintSound(audio);
    }
    // The sound preference is read once, when the print starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const onPrinted = useCallback(() => {
    delete document.documentElement.dataset.print;
    setPrinting(false);
  }, []);

  return { printing, onPrinted };
}
