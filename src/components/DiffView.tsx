import React, { useMemo, useState } from "react";
import { Columns2, Rows2 } from "lucide-react";
import { parseUnifiedDiff, type ParsedDiffLine } from "../lib/format";

interface DiffViewProps {
  diff: string;
  maxHeight?: string;
  showModeToggle?: boolean;
}

interface SplitRow {
  left?: ParsedDiffLine;
  right?: ParsedDiffLine;
  meta?: ParsedDiffLine;
}

function buildSplitRows(lines: ParsedDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === "meta" || cur.type === "hunk") {
      rows.push({ meta: cur });
      i++;
      continue;
    }
    if (cur.type === "context") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].type === "add") adds.push(lines[i++]);
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

export function DiffView({ diff, maxHeight = "360px", showModeToggle = true }: DiffViewProps) {
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const lines = useMemo(() => parseUnifiedDiff(diff), [diff]);
  const splitRows = useMemo(() => (mode === "split" ? buildSplitRows(lines) : []), [lines, mode]);
  const addCount = useMemo(() => lines.filter((l) => l.type === "add").length, [lines]);
  const delCount = useMemo(() => lines.filter((l) => l.type === "del").length, [lines]);

  if (!diff.trim()) {
    return (
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] px-3 py-5 text-center text-xs text-[var(--text-muted)]">
        No diff changes to display.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)]">
      {showModeToggle && (
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1">
          <span className="tabular-nums font-mono text-[10.5px]">
            {addCount > 0 && (
              <span className="mr-2" style={{ color: "var(--diff-add-fg)" }}>
                +{addCount}
              </span>
            )}
            {delCount > 0 && (
              <span style={{ color: "var(--diff-del-fg)" }}>-{delCount}</span>
            )}
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setMode("unified")}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition ${
                mode === "unified"
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Rows2 className="h-3 w-3" strokeWidth={1.65} />
              <span>Unified</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("split")}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition ${
                mode === "split"
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Columns2 className="h-3 w-3" strokeWidth={1.65} />
              <span>Split</span>
            </button>
          </div>
        </div>
      )}

      <div style={{ maxHeight }} className="overflow-auto font-mono text-[11.5px] leading-[1.58]">
        {mode === "unified" ? (
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => {
                if (line.type === "meta") {
                  return (
                    <tr
                      key={idx}
                      className="border-b border-[var(--border-subtle)]/50 bg-[var(--bg-subtle)]"
                    >
                      <td colSpan={3} className="px-2.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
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
                        className="px-2.5 py-1 text-[10.5px]"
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
                      className="w-9 select-none border-r border-[var(--border-subtle)]/40 px-2 text-right text-[10.5px] text-[var(--text-muted)]"
                      style={{ backgroundColor: isDel ? "var(--diff-del-gutter)" : undefined }}
                    >
                      {line.oldLine ?? ""}
                    </td>
                    <td
                      className="w-9 select-none border-r border-[var(--border-subtle)]/40 px-2 text-right text-[10.5px] text-[var(--text-muted)]"
                      style={{ backgroundColor: isAdd ? "var(--diff-add-gutter)" : undefined }}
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
                      <span className="mr-2 inline-block w-3 select-none opacity-65">
                        {isAdd ? "+" : isDel ? "-" : " "}
                      </span>
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {splitRows.map((row, idx) => {
                if (row.meta) {
                  const isHunk = row.meta.type === "hunk";
                  return (
                    <tr
                      key={idx}
                      style={{
                        backgroundColor: isHunk ? "var(--diff-hunk-bg)" : "var(--bg-subtle)",
                      }}
                    >
                      <td
                        colSpan={4}
                        className="px-2.5 py-0.5 text-[10.5px]"
                        style={{
                          color: isHunk ? "var(--diff-hunk-fg)" : "var(--text-muted)",
                        }}
                      >
                        {row.meta.text}
                      </td>
                    </tr>
                  );
                }
                const isDel = row.left?.type === "del";
                const isAdd = row.right?.type === "add";
                return (
                  <tr key={idx}>
                    <td
                      className="w-8 select-none border-r border-[var(--border-subtle)]/40 px-1.5 text-right text-[10px] text-[var(--text-muted)]"
                      style={{ backgroundColor: isDel ? "var(--diff-del-gutter)" : undefined }}
                    >
                      {row.left?.oldLine ?? ""}
                    </td>
                    <td
                      className="w-1/2 overflow-hidden border-r border-[var(--border-subtle)] px-2 whitespace-pre"
                      style={{
                        backgroundColor: isDel ? "var(--diff-del-bg)" : undefined,
                        color: isDel ? "var(--diff-del-fg)" : "var(--text-primary)",
                      }}
                    >
                      {row.left?.text ?? ""}
                    </td>
                    <td
                      className="w-8 select-none border-r border-[var(--border-subtle)]/40 px-1.5 text-right text-[10px] text-[var(--text-muted)]"
                      style={{ backgroundColor: isAdd ? "var(--diff-add-gutter)" : undefined }}
                    >
                      {row.right?.newLine ?? ""}
                    </td>
                    <td
                      className="w-1/2 overflow-hidden px-2 whitespace-pre"
                      style={{
                        backgroundColor: isAdd ? "var(--diff-add-bg)" : undefined,
                        color: isAdd ? "var(--diff-add-fg)" : "var(--text-primary)",
                      }}
                    >
                      {row.right?.text ?? ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
