"use client";

import { useEffect } from "react";

const PINNED = ".home-verdict, .rescue-verdict, .rail";

/**
 * A panel pinned beside the page can't be scrolled. If it grows taller than the window, say when a form
 * opens inside it, its last button sits below the bottom edge where no mouse can reach it. So a panel that
 * doesn't fit lets go of its pin and scrolls with the page, like any other part of it.
 */
export function PinnedPanels() {
  useEffect(() => {
    let queued = 0;
    const measure = () => {
      queued = 0;
      for (const panel of document.querySelectorAll<HTMLElement>(PINNED)) {
        const tooTall = panel.offsetHeight > window.innerHeight - 64;
        if ((panel.dataset.unpinned === "true") !== tooTall) panel.dataset.unpinned = String(tooTall);
      }
    };
    const soon = () => {
      if (!queued) queued = window.requestAnimationFrame(measure);
    };
    const sizes = new ResizeObserver(soon);
    const watch = () => {
      sizes.disconnect();
      for (const panel of document.querySelectorAll(PINNED)) sizes.observe(panel);
      soon();
    };
    const tree = new MutationObserver(watch);
    tree.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", soon);
    watch();
    return () => {
      tree.disconnect();
      sizes.disconnect();
      window.removeEventListener("resize", soon);
      if (queued) window.cancelAnimationFrame(queued);
    };
  }, []);
  return null;
}
