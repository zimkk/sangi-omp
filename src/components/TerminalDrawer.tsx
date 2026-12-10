import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Plus, RotateCcw, Send, Terminal as TerminalIcon, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  isTauriRuntime,
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  subscribePtyEvents,
} from "../lib/tauri";
import { baseName } from "../lib/format";

interface TermTab {
  id: string;
  label: string;
}

function SingleTerminalInstance({
  ptyId,
  cwd,
  theme,
  active,
  restartTick,
  onRegisterBufferGetter,
}: {
  ptyId: string;
  cwd: string;
  theme: "dark" | "light";
  active: boolean;
  restartTick: number;
  onRegisterBufferGetter: (ptyId: string, getter: () => string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12.5,
      lineHeight: 1.4,
      fontFamily:
        '"Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme:
        theme === "dark"
          ? {
              background: "#000000",
              foreground: "#ededed",
              cursor: "#ffffff",
              selectionBackground: "rgba(255,255,255,0.22)",
              black: "#111111",
              brightBlack: "#666666",
              red: "#e5484d",
              green: "#46a758",
              yellow: "#f5a623",
              blue: "#52a8ff",
              magenta: "#bf7af0",
              cyan: "#38bdf8",
              white: "#ededed",
            }
          : {
              background: "#fafafa",
              foreground: "#171717",
              cursor: "#171717",
              selectionBackground: "rgba(0,0,0,0.14)",
              black: "#171717",
              brightBlack: "#737373",
              red: "#dc2626",
              green: "#16a34a",
              yellow: "#d97706",
              blue: "#0070f3",
              magenta: "#9333ea",
              cyan: "#0284c7",
              white: "#fafafa",
            },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    onRegisterBufferGetter(ptyId, () => {
      const sel = term.getSelection();
      if (sel && sel.trim()) return sel.trim();
      const buf = term.buffer.active;
      const lines: string[] = [];
      const start = Math.max(0, buf.length - 40);
      for (let i = start; i < buf.length; i++) {
        const line = buf.getLine(i)?.translateToString(true) ?? "";
        if (line.trim()) lines.push(line);
      }
      return lines.join("\n");
    });

    let unlisten: (() => void) | undefined;
    let disposed = false;

    if (!isTauriRuntime()) {
      term.writeln("\x1b[90mSangi-omj PTY terminal requires the Tauri Rust desktop runtime.\x1b[0m");
    } else {
      subscribePtyEvents(
        (env) => {
          if (!disposed && env.ptyId === ptyId) {
            term.write(env.data);
          }
        },
        (id) => {
          if (!disposed && id === ptyId) {
            term.writeln("\r\n\x1b[90m[shell exited — click restart to respawn]\x1b[0m");
          }
        }
      ).then((fn) => {
        unlisten = fn;
        if (!disposed) {
          void ptySpawn(ptyId, cwd || ".", term.cols, term.rows).catch((err) => {
            term.writeln(`\x1b[31mFailed to spawn shell: ${String(err)}\x1b[0m`);
          });
        }
      });

      term.onData((data) => {
        void ptyWrite(ptyId, data);
      });
    }

    const resizeObserver = new ResizeObserver(() => {
      try {
        fit.fit();
        if (isTauriRuntime()) {
          void ptyResize(ptyId, term.cols, term.rows);
        }
      } catch {
        // ignore
      }
    });
    resizeObserver.observe(el);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      unlisten?.();
      term.dispose();
      void ptyKill(ptyId);
    };
  }, [cwd, onRegisterBufferGetter, ptyId, restartTick, theme]);

  return (
    <div
      ref={containerRef}
      className={`h-full w-full p-2 ${active ? "block" : "hidden"}`}
    />
  );
}

export function TerminalDrawer() {
  const { activeWorkspace, theme, setTerminalOpen, insertIntoComposer } = useApp();
  const [height, setHeight] = useState(250);
  const [termTabs, setTermTabs] = useState<TermTab[]>([
    { id: "sangi-term-1", label: "shell 1" },
  ]);
  const [activeTermId, setActiveTermId] = useState("sangi-term-1");
  const [restartTicks, setRestartTicks] = useState<Record<string, number>>({});
  const gettersRef = useRef<Map<string, () => string>>(new Map());

  const registerGetter = React.useCallback((id: string, fn: () => string) => {
    gettersRef.current.set(id, fn);
  }, []);

  const addTermTab = () => {
    const num = termTabs.length + 1;
    const id = `sangi-term-${Date.now().toString(36)}`;
    setTermTabs((prev) => [...prev, { id, label: `shell ${num}` }]);
    setActiveTermId(id);
  };

  const closeTermTab = (id: string) => {
    void ptyKill(id);
    gettersRef.current.delete(id);
    setTermTabs((prev) => {
      if (prev.length <= 1) {
        setTerminalOpen(false);
        return prev;
      }
      const next = prev.filter((t) => t.id !== id);
      if (activeTermId === id) {
        setActiveTermId(next[next.length - 1].id);
      }
      return next;
    });
  };

  const sendOutputToAgent = () => {
    const getter = gettersRef.current.get(activeTermId);
    const snippet = getter?.();
    if (!snippet) return;
    insertIntoComposer(`\n\`\`\`terminal\n${snippet}\n\`\`\`\nHelp me diagnose this terminal output.`);
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(540, Math.max(140, startH + (startY - ev.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      style={{ height }}
      className="flex shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
    >
      <div
        onMouseDown={startResize}
        className="h-1 cursor-ns-resize transition hover:bg-[var(--border-strong)]"
      />

      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          <TerminalIcon className="mr-1 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          {termTabs.map((t) => {
            const active = t.id === activeTermId;
            return (
              <div
                key={t.id}
                className={`group flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] ${
                  active
                    ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <button type="button" onClick={() => setActiveTermId(t.id)}>
                  {t.label}
                </button>
                {termTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTermTab(t.id)}
                    className="opacity-60 hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={addTermTab}
            title="New terminal tab"
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" />
          </button>
          <span className="ml-1 hidden font-mono text-[10.5px] text-[var(--text-muted)] sm:inline">
            · {activeWorkspace ? baseName(activeWorkspace) : "~"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={sendOutputToAgent}
            title="Send selected text (or last 40 lines) into Sangi-omj composer"
            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
          >
            <Send className="h-2.5 w-2.5" />
            <span>Send to Agent</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setRestartTicks((prev) => ({
                ...prev,
                [activeTermId]: (prev[activeTermId] ?? 0) + 1,
              }))
            }
            title="Restart active shell"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setTerminalOpen(false)}
            title="Close terminal (⌘J)"
            className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        {termTabs.map((t) => (
          <SingleTerminalInstance
            key={t.id}
            ptyId={t.id}
            cwd={activeWorkspace}
            theme={theme}
            active={t.id === activeTermId}
            restartTick={restartTicks[t.id] ?? 0}
            onRegisterBufferGetter={registerGetter}
          />
        ))}
      </div>
    </div>
  );
}
