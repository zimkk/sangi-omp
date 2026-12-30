import React, { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodePreview } from "./CodePreview";
import { Check, Copy } from "lucide-react";
import { findLinks } from "../lib/terminalLinks";
import { WebLink } from "./WebLink";

interface CodeBlockProps {
  language?: string;
  code: string;
}

function CodeBlock({ language, code }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5">
        <span className="font-mono text-caption text-[var(--text-muted)]">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          {copied ? <Check className="h-3 w-3 text-[var(--status-green)]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-3.5 text-body leading-[1.6]">
        <CodePreview code={code} language={language} />
      </pre>
    </div>
  );
}

const PLUGINS = [remarkGfm];
/** Not made anew for each render: React would replace every link while text is still arriving, and
 * the click on one would get lost. */
const COMPONENTS: Components = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || "");
    const text = String(children).replace(/\n$/, "");
    const isBlock = Boolean(match) || text.includes("\n");
    if (isBlock) {
      return <CodeBlock language={match?.[1]} code={text} />;
    }
    // Written as code, an address is still one that people want to open
    const [link] = findLinks(text);
    return (
      <code
        className="rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-body text-[var(--text-primary)]"
        {...props}
      >
        {link?.text === text ? <WebLink href={link.url}>{children}</WebLink> : children}
      </code>
    );
  },
  a({ href, children }) {
    return <WebLink href={href}>{children}</WebLink>;
  },
  pre({ children }) {
    return <>{children}</>;
  },
};

export const MarkdownView = React.memo(function MarkdownView({ content }: { content: string }) {
  return (
    <div className="sangi-prose break-words">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
