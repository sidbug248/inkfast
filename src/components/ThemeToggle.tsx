"use client";

import { useEffect, useState } from "react";

const KEY = "receipts-theme";

export function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    // With no choice made here, the page follows the computer's theme, and so does this button's word, even
    // when the computer switches while the page is open.
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const read = () => {
      const explicit = document.documentElement.dataset.theme;
      setDark(explicit ? explicit === "dark" : query.matches);
    };
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);

  const flip = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      window.localStorage.setItem(KEY, next ? "dark" : "light");
    } catch {
      // Storage can be refused. The theme still applies for this visit.
    }
  };

  return (
    <button type="button" className="button button--quiet" onClick={flip} data-shortcut="theme">
      {dark ? "Use light theme" : "Use dark theme"}
    </button>
  );
}
