import { useState } from "react";
import { SECONDARY_BUTTON_CLASS } from "./FormField";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Some browsers block clipboard access; showing the text lets them copy it by hand.
      prompt("Copy this link:", text);
    }
  }

  return (
    <button type="button" onClick={copy} className={SECONDARY_BUTTON_CLASS}>
      {copied ? "Copied" : label}
    </button>
  );
}
