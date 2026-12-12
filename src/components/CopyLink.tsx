"use client";

import { useState } from "react";
import { toast } from "@/lib/toast";

export function CopyLink({ path, base }: { path: string; base?: string }) {
  const [message, setMessage] = useState("");

  const copy = async () => {
    const url = `${base ?? window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Verify link copied.");
      toast("Link copied");
    } catch {
      setMessage(`Couldn't reach the clipboard. The link is ${url}`);
    }
  };

  return (
    <>
      <button type="button" className="button" onClick={copy}>
        Copy the verify link
      </button>
      <p role="status" className="copy-status">
        {message}
      </p>
    </>
  );
}
