"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { demo, useDemo } from "@/lib/demo-store";

const SHORTCUTS = [
  ["?", "Show this list"],
  ["h", "Go to this week"],
  ["r", "Go to pilot rescue"],
  ["p", "Go to policy"],
  ["j", "Next receipt in the list"],
  ["k", "Previous receipt in the list"],
  ["a", "Jump to the Approve button. Press Enter to stamp"],
  ["l", "Turn plain language on or off"],
  ["v", "On this week, switch between the rail and the list"],
];

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("input, textarea, select, [contenteditable='true']");
};

/** Moves focus through the receipt lines on Home. */
function moveFocus(direction: 1 | -1) {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("[data-line-link]"));
  if (!links.length) return;
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  const next = index === -1 ? (direction === 1 ? 0 : links.length - 1) : Math.min(links.length - 1, Math.max(0, index + direction));
  links[next].focus();
}

export function ShortcutHelp() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { shortcuts, plain, view } = useDemo();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (dialog.current?.open) return;
      if (event.key === "?") {
        event.preventDefault();
        dialog.current?.showModal();
        return;
      }
      if (!shortcuts) return;
      switch (event.key) {
        case "h":
          router.push("/");
          break;
        case "r":
          router.push("/rescue");
          break;
        case "p":
          router.push("/policy");
          break;
        case "j":
          moveFocus(1);
          break;
        case "k":
          moveFocus(-1);
          break;
        case "a":
          document.querySelector<HTMLButtonElement>("[data-approve]")?.focus();
          break;
        case "l":
          if (document.querySelector("[data-plain-toggle]")) demo.setPref("plain", !(plain ?? true));
          break;
        case "v":
          if (document.querySelector("[data-view-toggle]")) demo.setView(view === "list" ? "rail" : "list");
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, shortcuts, plain, view]);

  return (
    <>
      <button type="button" className="button button--quiet" onClick={() => dialog.current?.showModal()}>
        Keyboard shortcuts
      </button>
      <dialog ref={dialog} aria-labelledby="shortcut-title">
        <div className="shortcut-body">
          <h2 id="shortcut-title">Keyboard shortcuts</h2>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={shortcuts}
              onChange={(event) => demo.setPref("shortcuts", event.target.checked)}
            />
            <span>Single-key shortcuts <span className="toggle-state" aria-hidden>{shortcuts ? "on" : "off"}</span><span className="block field-note">The question mark key always opens this list.</span></span>
          </label>
          <dl className="shortcut-list">
            {SHORTCUTS.map(([key, label]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{label}</dd>
              </div>
            ))}
          </dl>
          <form method="dialog">
            <button className="button">Close</button>
          </form>
        </div>
      </dialog>
    </>
  );
}
