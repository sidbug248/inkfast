"use client";

import { useEffect, useState } from "react";
import { TOAST_EVENT } from "@/lib/toast";

/** Shows one toast at a time, for four seconds. Visual only: the page's own status lines speak for it. */
export function Toaster() {
  const [message, setMessage] = useState<{ text: string; key: number } | null>(null);
  useEffect(() => {
    let timer = 0;
    const show = (event: Event) => {
      const text = (event as CustomEvent<string>).detail;
      window.clearTimeout(timer);
      setMessage({ text, key: Date.now() });
      timer = window.setTimeout(() => setMessage(null), 4000);
    };
    window.addEventListener(TOAST_EVENT, show);
    return () => {
      window.removeEventListener(TOAST_EVENT, show);
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <div className="toast-host no-print" aria-hidden>
      {message && (
        <p className="toast" key={message.key} data-testid="toast">
          {message.text}
        </p>
      )}
    </div>
  );
}
