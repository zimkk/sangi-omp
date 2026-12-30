import React, { useEffect, useMemo, useState } from "react";
import { linkMarkup } from "../lib/codeLinks";
import { LinkedText, useLinksInside } from "./WebLink";

type Highlighter = typeof import("highlight.js").default;
let loaded: Highlighter | undefined;

/** Share the language bundle across chat and file previews. Render plain text
 * while it loads, when a grammar fails, or for large auto-detection inputs. */
export function CodePreview({ code, language }: { code: string; language?: string }) {
  const [highlighter, setHighlighter] = useState(() => loaded);
  const limit = language ? 100_000 : 20_000;
  const enabled = code.length > 0 && code.length <= limit;
  useEffect(() => {
    if (!enabled || highlighter) return;
    let active = true;
    void import("highlight.js").then(({ default: hljs }) => {
      loaded = hljs;
      if (active) setHighlighter(() => hljs);
    }).catch(() => { /* Keep the readable text fallback. */ });
    return () => { active = false; };
  }, [enabled, highlighter]);

  const markup = useMemo(() => {
    if (!enabled || !highlighter) return;
    try {
      if (language && highlighter.getLanguage(language)) {
        return linkMarkup(highlighter.highlight(code, { language }).value, code);
      }
      if (code.length <= 20_000) return linkMarkup(highlighter.highlightAuto(code).value, code);
    } catch {
      return undefined;
    }
  }, [code, enabled, highlighter, language]);

  const links = useLinksInside();
  return markup === undefined ? (
    <code className="hljs font-mono">{enabled ? <LinkedText text={code} /> : code}</code>
  ) : (
    <code className="hljs font-mono" {...links} dangerouslySetInnerHTML={{ __html: markup }} />
  );
}
