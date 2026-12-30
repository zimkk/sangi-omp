import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { QUIET_BUTTON } from "./ProviderButtons";

/** The code that ties a page of a provider to this sign-in. */
export function SignInCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-caption text-[var(--text-secondary)]">The code for that page:</span>
      <span className="font-mono text-[17px] font-semibold tracking-[0.08em] text-[var(--text-primary)] select-all">
        {code}
      </span>
      <button
        type="button"
        className={QUIET_BUTTON}
        onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {})}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
