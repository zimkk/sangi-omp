import React from "react";
import { parseUnifiedDiff } from "../lib/format";

interface DiffViewProps {
  diff: string;
  maxHeight?: string;
}

export function DiffView({ diff, maxHeight = "360px" }: DiffViewProps) {
  const lines = React.useMemo(() => parseUnifiedDiff(diff), [diff]);

  if (!diff.trim()) {
    return (
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-code)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
        No diff lines to display.
      </div>
    );
  }

  return (
    <div
      style={{ maxHeight }}
      className="overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-code)] font-mono text-[12px] leading-[1.55]"
    >
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, idx) => {
            if (line.type === "meta") {
              return (
                <tr key={idx} className="border-b border-[var(--border-subtle)]/50 bg-[var(--bg-subtle)]">
                  <td colSpan={3} className="px-2.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                    {line.text}
                  </td>
                </tr>
              );
            }
            if (line.type === "hunk") {
              return (
                <tr key={idx} style={{ backgroundColor: "var(--diff-hunk-bg)" }}>
                  <td
                    colSpan={3}
                    className="px-2.5 py-1 text-[11px]"
                    style={{ color: "var(--diff-hunk-fg)" }}
                  >
                    {line.text}
                  </td>
                </tr>
              );
            }

            const isAdd = line.type === "add";
            const isDel = line.type === "del";

            return (
              <tr
                key={idx}
                style={{
                  backgroundColor: isAdd
                    ? "var(--diff-add-bg)"
                    : isDel
                      ? "var(--diff-del-bg)"
                      : undefined,
                }}
              >
                <td
                  className="w-10 select-none border-r border-[var(--border-subtle)]/40 px-2 text-right text-[11px] text-[var(--text-muted)]"
                  style={{
                    backgroundColor: isDel ? "var(--diff-del-gutter)" : undefined,
                  }}
                >
                  {line.oldLine ?? ""}
                </td>
                <td
                  className="w-10 select-none border-r border-[var(--border-subtle)]/40 px-2 text-right text-[11px] text-[var(--text-muted)]"
                  style={{
                    backgroundColor: isAdd ? "var(--diff-add-gutter)" : undefined,
                  }}
                >
                  {line.newLine ?? ""}
                </td>
                <td
                  className="whitespace-pre px-2.5"
                  style={{
                    color: isAdd
                      ? "var(--diff-add-fg)"
                      : isDel
                        ? "var(--diff-del-fg)"
                        : "var(--text-primary)",
                  }}
                >
                  <span className="mr-2 inline-block w-3 select-none opacity-75">
                    {isAdd ? "+" : isDel ? "-" : " "}
                  </span>
                  {line.text}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
