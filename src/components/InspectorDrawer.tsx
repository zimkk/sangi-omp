import React, { useEffect, useState } from "react";
import hljs from "highlight.js";
import {
  Activity,
  AtSign,
  FileCode,
  FileDiff,
  FolderTree,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { getGitDiff, readWorkspaceFile, searchWorkspaceFiles } from "../lib/tauri";
import { DiffView } from "./DiffView";
import { formatCost, formatTokens } from "../lib/format";
import type { FileContentResult, WorkspaceFileEntry } from "../types/omp";

export function InspectorDrawer() {
  const {
    inspectorTab,
    setInspectorTab,
    activeWorkspace,
    gitStatus,
    refreshGitStatus,
    sessionStats,
    ompState,
    rpcLog,
    clearRpcLog,
    insertIntoComposer,
  } = useApp();

  // Changes tab state
  const [selectedDiffFile, setSelectedDiffFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [loadingDiff, setLoadingDiff] = useState(false);

  // Files tab state
  const [fileQuery, setFileQuery] = useState("");
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [previewFile, setPreviewFile] = useState<FileContentResult | null>(null);

  useEffect(() => {
    if (inspectorTab !== "changes" || !activeWorkspace) return;
    let active = true;
    setLoadingDiff(true);
    getGitDiff(activeWorkspace, selectedDiffFile ?? undefined)
      .then((txt) => {
        if (active) setDiffText(txt);
      })
      .catch(() => {
        if (active) setDiffText("");
      })
      .finally(() => {
        if (active) setLoadingDiff(false);
      });
    return () => {
      active = false;
    };
  }, [inspectorTab, activeWorkspace, selectedDiffFile, gitStatus]);

  useEffect(() => {
    if (inspectorTab !== "files" || !activeWorkspace) return;
    let active = true;
    searchWorkspaceFiles(activeWorkspace, fileQuery, 80)
      .then((res) => {
        if (active) setFiles(res);
      })
      .catch(() => {
        if (active) setFiles([]);
      });
    return () => {
      active = false;
    };
  }, [inspectorTab, activeWorkspace, fileQuery]);

  const openFilePreview = async (rel: string) => {
    if (!activeWorkspace) return;
    try {
      const res = await readWorkspaceFile(activeWorkspace, rel);
      setPreviewFile(res);
    } catch {
      setPreviewFile(null);
    }
  };

  const highlightedPreview = React.useMemo(() => {
    if (!previewFile) return "";
    try {
      return hljs.highlightAuto(previewFile.content).value;
    } catch {
      return previewFile.content;
    }
  }, [previewFile]);

  return (
    <aside className="flex h-full w-[380px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      {/* Vercel-minimal Tab Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setInspectorTab("changes")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition ${
              inspectorTab === "changes"
                ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FileDiff className="h-3.5 w-3.5" />
            <span>Changes</span>
            {gitStatus.files.length > 0 && (
              <span className="rounded-full bg-[var(--bg-canvas)] px-1.5 font-mono text-[10px] text-[var(--text-secondary)]">
                {gitStatus.files.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setInspectorTab("files")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition ${
              inspectorTab === "files"
                ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FolderTree className="h-3.5 w-3.5" />
            <span>Files</span>
          </button>

          <button
            type="button"
            onClick={() => setInspectorTab("session")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition ${
              inspectorTab === "session"
                ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Session</span>
          </button>
        </div>

        {inspectorTab === "changes" && (
          <button
            type="button"
            onClick={() => void refreshGitStatus()}
            title="Refresh git status"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className={`h-3 w-3 ${loadingDiff ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>

      {/* CHANGES TAB */}
      {inspectorTab === "changes" && (
        <div className="flex min-h-0 flex-1 flex-col">
          {!gitStatus.isGitRepo ? (
            <div className="p-6 text-center text-[12px] text-[var(--text-muted)]">
              This workspace is not a git repository.
            </div>
          ) : gitStatus.files.length === 0 ? (
            <div className="p-6 text-center text-[12px] text-[var(--text-muted)]">
              Working tree clean on{" "}
              <span className="font-mono text-[var(--text-primary)]">
                {gitStatus.branch || "HEAD"}
              </span>
              .
            </div>
          ) : (
            <>
              <div className="max-h-48 shrink-0 space-y-0.5 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
                <button
                  type="button"
                  onClick={() => setSelectedDiffFile(null)}
                  className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[11.5px] ${
                    selectedDiffFile === null
                      ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <span>All modified files</span>
                  <span className="text-[10.5px] text-[var(--text-muted)]">
                    {gitStatus.files.length}
                  </span>
                </button>
                {gitStatus.files.map((f) => {
                  const active = selectedDiffFile === f.path;
                  const badgeColor =
                    f.status === "added" || f.status === "untracked"
                      ? "var(--status-green)"
                      : f.status === "deleted"
                        ? "var(--status-red)"
                        : "var(--status-amber)";
                  return (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => setSelectedDiffFile(f.path)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left font-mono text-[11.5px] transition ${
                        active
                          ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{f.path}</span>
                      <span className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
                        {f.additions > 0 && (
                          <span style={{ color: "var(--diff-add-fg)" }}>+{f.additions}</span>
                        )}
                        {f.deletions > 0 && (
                          <span style={{ color: "var(--diff-del-fg)" }}>-{f.deletions}</span>
                        )}
                        <span
                          className="font-semibold uppercase"
                          style={{ color: badgeColor }}
                        >
                          {f.status.charAt(0)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-2.5">
                <DiffView diff={diffText} maxHeight="100%" />
              </div>
            </>
          )}
        </div>
      )}

      {/* FILES TAB */}
      {inspectorTab === "files" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-[var(--border-subtle)] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="Search workspace files…"
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          </div>

          <div className="max-h-56 shrink-0 space-y-0.5 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
            {files.map((file) => {
              const active = previewFile?.relativePath === file.relativePath;
              return (
                <div
                  key={file.relativePath}
                  className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1 font-mono text-[11.5px] ${
                    active
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openFilePreview(file.relativePath)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <FileCode className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate">{file.relativePath}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => insertIntoComposer(`@${file.relativePath}`)}
                    title="Mention file in composer"
                    className="hidden rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)] group-hover:block"
                  >
                    <AtSign className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-2.5">
            {previewFile ? (
              <div className="flex h-full flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">{previewFile.relativePath}</span>
                  <span className="shrink-0">{previewFile.lineCount} lines</span>
                </div>
                <pre className="m-0 flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-[1.55]">
                  <code
                    className="hljs"
                    dangerouslySetInnerHTML={{ __html: highlightedPreview }}
                  />
                </pre>
              </div>
            ) : (
              <div className="py-10 text-center text-[12px] text-[var(--text-muted)]">
                Select a file above to preview or click <span className="font-mono">@</span> to mention it.
              </div>
            )}
          </div>
        </div>
      )}

      {/* SESSION & RPC WIRE TELEMETRY TAB */}
      {inspectorTab === "session" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">Tokens</div>
              <div className="mt-0.5 font-mono text-[14px] font-semibold text-[var(--text-primary)]">
                {formatTokens(sessionStats?.tokens.total)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                in {formatTokens(sessionStats?.tokens.input)} · out{" "}
                {formatTokens(sessionStats?.tokens.output)}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <div className="text-[10.5px] text-[var(--text-muted)]">Session Cost</div>
              <div className="mt-0.5 font-mono text-[14px] font-semibold text-[var(--text-primary)]">
                {formatCost(sessionStats?.cost)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                cache {formatTokens(sessionStats?.tokens.cacheRead)}
              </div>
            </div>

            <div className="col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">Context Window</span>
                <span className="font-mono text-[var(--text-primary)]">
                  {formatTokens(sessionStats?.contextUsage?.tokens)} /{" "}
                  {formatTokens(sessionStats?.contextUsage?.contextWindow || ompState.model?.contextWindow)}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--text-primary)] transition-all"
                  style={{
                    width: `${Math.min(100, Math.max(1, sessionStats?.contextUsage?.percent ?? 0))}%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="mt-4 mb-1.5 flex items-center justify-between">
            <span className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
              omp rpc-ui wire log
            </span>
            <button
              type="button"
              onClick={clearRpcLog}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2 font-mono text-[11px]">
            {rpcLog.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">
                No RPC frames recorded yet.
              </div>
            ) : (
              rpcLog.map((item) => (
                <details
                  key={item.id}
                  className="rounded border border-transparent px-1.5 py-1 hover:border-[var(--border-subtle)]"
                >
                  <summary className="flex cursor-pointer items-center gap-2">
                    <span
                      className="w-6 shrink-0 text-[10px] uppercase"
                      style={{
                        color:
                          item.direction === "out"
                            ? "var(--status-blue)"
                            : item.direction === "stderr"
                              ? "var(--status-red)"
                              : "var(--status-green)",
                      }}
                    >
                      {item.direction}
                    </span>
                    <span className="truncate text-[var(--text-primary)]">{item.summary}</span>
                  </summary>
                  <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all text-[10px] text-[var(--text-muted)]">
                    {item.raw}
                  </pre>
                </details>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
