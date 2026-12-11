import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Eraser, Plus, RotateCcw, Send, X } from "lucide-react";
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
import { SangiVoxelLogo } from "./SangiLogo";

interface TermTab {
  id: string;
  label: string;
}

/** Curated Sangi-omj Obsidian & Ember terminal palettes */
export const SANGI_TERM_THEME_DARK = {
  background: "#09080c",
  foreground: "#f0ece6",
  cursor: "#e86f4a",
  cursorAccent: "#09080c",
  selectionBackground: "rgba(232, 111, 74, 0.28)",
  selectionForeground: "#ffffff",
  black: "#18161d",
  brightBlack: "#6d6662",
  red: "#f26d6d",
  brightRed: "#ff8c8c",
  green: "#62d992",
  brightGreen: "#89ebb0",
  yellow: "#f2be5c",
  brightYellow: "#ffd480",
  blue: "#7ab5ff",
  brightBlue: "#a3ccff",
  magenta: "#d69aff",
  brightMagenta: "#e7bfff",
  cyan: "#6ad9d2",
  brightCyan: "#96ede7",
  white: "#e5e0d8",
  brightWhite: "#faf8f5",
};

export const SANGI_TERM_THEME_LIGHT = {
  background: "#f6f4ef",
  foreground: "#1c1917",
  cursor: "#d95b34",
  cursorAccent: "#f6f4ef",
  selectionBackground: "rgba(217, 91, 52, 0.18)",
  selectionForeground: "#1c1917",
  black: "#1c1917",
  brightBlack: "#78716c",
  red: "#c93b3b",
  brightRed: "#dc2626",
  green: "#15803d",
  brightGreen: "#16a34a",
  yellow: "#b45309",
  brightYellow: "#d97706",
  blue: "#1d4ed8",
  brightBlue: "#2563eb",
  magenta: "#7e22ce",
  brightMagenta: "#9333ea",
  cyan: "#0e7490",
  brightCyan: "#0891b2",
  white: "#e7e5e4",
  brightWhite: "#fafaf9",
};

function SingleTerminalInstance({
  ptyId,
  cwd,
  theme,
  cursorStyle,
  cursorBlink,
  fontSize,
  showBanner,
  active,
  restartTick,
  onRegisterHandles,
}: {
  ptyId: string;
  cwd: string;
  theme: "dark" | "light";
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
  fontSize: number;
  showBanner: boolean;
  active: boolean;
  restartTick: number;
  onRegisterHandles: (
    ptyId: string,
    handles: { getText: () => string; clear: () => void }
  ) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink,
      cursorStyle,
      cursorWidth: 2,
      fontSize,
      lineHeight: 1.45,
      letterSpacing: 0.1,
      fontFamily:
        '"Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: theme === "dark" ? SANGI_TERM_THEME_DARK : SANGI_TERM_THEME_LIGHT,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    onRegisterHandles(ptyId, {
      getText: () => {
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
      },
      clear: () => term.clear(),
    });

    let unlisten: (() => void) | undefined;
    let disposed = false;

    if (!isTauriRuntime()) {
      term.writeln(
        "\x1b[38;2;232;111;74m◆ sangi://shell\x1b[0m \x1b[90m— launch via `bun run tauri:dev` for live Rust PTY.\x1b[0m"
      );
    } else {
      if (showBanner) {
        term.writeln(
          `\x1b[38;2;232;111;74m◆ sangi://shell\x1b[0m \x1b[90m(${baseName(cwd || ".")})\x1b[0m`
        );
      }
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
  }, [cursorBlink, cursorStyle, cwd, fontSize, onRegisterHandles, ptyId, restartTick, showBanner, theme]);

  return (
    <div
      ref={containerRef}
      style={{
        backgroundColor:
          theme === "dark"
            ? SANGI_TERM_THEME_DARK.background
            : SANGI_TERM_THEME_LIGHT.background,
      }}
      className={`h-full w-full px-3 py-2 ${active ? "block" : "hidden"}`}
    />
  );
}

export function TerminalDrawer() {
  const { activeWorkspace, theme, setTerminalOpen, insertIntoComposer, settings } = useApp();
  const [height, setHeight] = useState(255);
  const [termTabs, setTermTabs] = useState<TermTab[]>([
    { id: "sangi-term-1", label: "shell 1" },
  ]);
  const [activeTermId, setActiveTermId] = useState("sangi-term-1");
  const [restartTicks, setRestartTicks] = useState<Record<string, number>>({});
  const handlesRef = useRef<Map<string, { getText: () => string; clear: () => void }>>(
    new Map()
  );

  const registerHandles = React.useCallback(
    (id: string, handles: { getText: () => string; clear: () => void }) => {
      handlesRef.current.set(id, handles);
    },
    []
  );

  const addTermTab = () => {
    const num = termTabs.length + 1;
    const id = `sangi-term-${Date.now().toString(36)}`;
    setTermTabs((prev) => [...prev, { id, label: `shell ${num}` }]);
    setActiveTermId(id);
  };

  const closeTermTab = (id: string) => {
    void ptyKill(id);
    handlesRef.current.delete(id);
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
    const snippet = handlesRef.current.get(activeTermId)?.getText();
    if (!snippet) return;
    insertIntoComposer(
      `\n\`\`\`terminal\n${snippet}\n\`\`\`\nHelp me diagnose this terminal output.`
    );
  };

  const clearActiveTerm = () => {
    handlesRef.current.get(activeTermId)?.clear();
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: MouseEvent) => {
      const next = Math.min(540, Math.max(150, startH + (startY - ev.clientY)));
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
      className="flex shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-rail)]"
    >
      {/* Ember hover resize rail */}
      <div
        onMouseDown={startResize}
        className="h-[3px] cursor-ns-resize transition hover:bg-[var(--brand)]/60"
      />

      {/* Branded Sangi Terminal Chrome */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-3 select-none">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          <div className="mr-1 flex items-center gap-1.5">
            <SangiVoxelLogo className="h-4 w-4 shrink-0" />
            <span className="font-mono text-[11px] font-medium text-[var(--text-secondary)]">
              sangi://shell
            </span>
          </div>

          <div className="h-3.5 w-[1px] bg-[var(--border-subtle)]" />

          {termTabs.map((t) => {
            const active = t.id === activeTermId;
            return (
              <div
                key={t.id}
                className={`group relative flex h-6 items-center gap-1 rounded-md px-2 font-mono text-[11px] transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {active && (
                  <span
                    className="pointer-events-none absolute right-2 bottom-0 left-2 h-[1.5px] rounded-full"
                    style={{ backgroundColor: "var(--brand)" }}
                  />
                )}
                <button type="button" onClick={() => setActiveTermId(t.id)}>
                  {t.label}
                </button>
                {termTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTermTab(t.id)}
                    className="opacity-50 hover:opacity-100"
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
            title="New shell tab"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" strokeWidth={1.7} />
          </button>

          <span className="ml-1 hidden font-mono text-[10.5px] text-[var(--text-muted)] md:inline">
            {activeWorkspace ? baseName(activeWorkspace) : "~"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={sendOutputToAgent}
            title="Send selected output (or last 40 lines) into Sangi composer"
            className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-[10.5px] font-medium transition hover:opacity-90"
            style={{
              backgroundColor: "var(--brand-soft)",
              color: "var(--brand)",
            }}
          >
            <Send className="h-2.5 w-2.5" strokeWidth={1.8} />
            <span>Send to Sangi</span>
          </button>

          <button
            type="button"
            onClick={clearActiveTerm}
            title="Clear terminal"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Eraser className="h-3 w-3" strokeWidth={1.65} />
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
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.65} />
          </button>

          <button
            type="button"
            onClick={() => setTerminalOpen(false)}
            title="Close terminal (⌘J)"
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.65} />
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
            cursorStyle={settings.terminalCursorStyle}
            cursorBlink={settings.terminalCursorBlink}
            fontSize={settings.terminalFontSize}
            showBanner={settings.terminalShowBanner}
            active={t.id === activeTermId}
            restartTick={restartTicks[t.id] ?? 0}
            onRegisterHandles={registerHandles}
          />
        ))}
      </div>
    </div>
  );
}
